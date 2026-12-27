import type { ThreadActionScope } from "../../data/src/thread-action-scope";
import { RetainedMap, retainedStringBytes, type RetainedBudget } from "../../data/src/retained-budget";
import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { Cancel, DELETE_SET_LIMIT, type Operations, type OpError, type Outcome, type HistoryWindowArgs, type HistoryWindowResult } from "../../data/src";
import { LANE_CONCURRENCY, LANE_EXCERPT_CHARS, LANE_OPENED_MAX, LANE_PAGE, LANE_QUEUE_MAX, LaneReader, laneGraph, needKey, type LaneNeed, type LaneSlice } from "./branch-lanes";
import { readFamily, readRewind, type BranchFamily as BranchFamilyPayload, type BranchItem, type RewindFacts } from "./branches";
import { CAPABILITY_TAGS, checkTag, TAGS_PER_CALL, type TagInvalid } from "./org";
import { readFailed } from "./accepted-page";
import type { Translate } from "./i18n";
import { refusalWords } from "./refusal-words";
import type { ThreadDeleteOutcome, UnconfirmedDelete } from "./thread-delete-outcome";

const BRANCH_PAGE = 200;
const BRANCH_PAGES = 4;
const BRANCH_RESTARTS = 3;
const expired = (e: OpError) => e.kind === "owner" && e.code === "cursor_expired";

// A family read can refresh labels without changing the path that qualifies a point.
function samePath(shown: BranchItem | undefined, current: BranchItem | undefined): boolean {
  return !!shown && !!current && shown.threadId === current.threadId && shown.selectionRevision === current.selectionRevision
    && shown.tipNodeId === current.tipNodeId && shown.pathNodes === current.pathNodes;
}

/**
 * The scope Branches keeps its cut in (Studio issue 651): none before a Core was first connected, else the last
 * connected data directory, compared as `ownerIdentityChange` compares it. A lost or new instance of the same directory
 * keeps the scope; only another directory changes it.
 */
export function branchScope(lastOwner: string | null | undefined, dataDir: string | undefined): string | undefined {
  return lastOwner === undefined ? undefined : JSON.stringify(dataDir ?? null);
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
    if (budget && !staging) return { ok: false, error: { kind: "busy", diagnosticText: "Family does not fit the retained read budget" } };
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
        if (staging && !staging.resize(bytes)) return { ok: false, error: { kind: "busy", diagnosticText: "Family does not fit the retained read budget" } };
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
        return { ok: false, error: { kind: "invalid_response", diagnosticText: "Branch parent path changed during read" } };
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
type BranchResult = Extract<ForkState | RewindState, { kind: "done" }>;
type AttemptState = { kind: "branch_write" | "send_write" } | { kind: "ready" | "branch_not_sent" }
  | { kind: "uncertain"; followUp: boolean; receipt: string }
  | { kind: "checked_done"; result: BranchResult };
interface BranchAttempt {
  id: string;
  kind: BranchKind;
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
  readonly actionError: Signal<{ operation: "thread.fork" | "thread.rewind" | "draft.submit"; error: OpError } | undefined> = signal(undefined);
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
  private projectionEpoch = 0;
  private ownerGeneration = 0;
  private readonly observedOwner = signal<string | undefined>(undefined);
  private ownerObserved = false;
  private observedScope: string | undefined;
  private scopeObserved = false;
  /**
   * The instance that answered the shown key's family read and projected it (accepted or refused); undefined while
   * that demand is outstanding (a read or projection the connection ended). And the instance the shown family came from.
   */
  private answeredBy: string | undefined;
  private readonly acceptedFrom = signal<string | undefined>(undefined);
  /**
   * The data directory the shown cut belongs to (Studio issue 651). Another directory's facts are not this one's, so
   * a proved move starts over; a lost or new instance of the same directory does not.
   */
  private scopeChanged(scope: string | undefined): void {
    if (this.scopeObserved && scope === this.observedScope) return;
    this.scopeObserved = true;
    this.observedScope = scope;
    ++this.ownerGeneration;
    this.leave();
    this.families.clear();
    this.graphCuts.clear();
  }
  /**
   * The live instance. Its loss or replacement retires the reads bound to it and fences actions taken before; the
   * accepted family, cut, selection and preview stay until a read from the current instance replaces them (#603 rule).
   */
  ownerChanged(owner: string | undefined): void {
    if (this.ownerObserved && owner === this.observedOwner.peek()) return;
    this.ownerObserved = true;
    ++this.ownerGeneration;
    const flight = this.flight;
    this.flight = undefined;
    flight?.cancel.cancel();
    const projection = this.projection.peek();
    this.projectionRetries = 0;
    // A cancelled family read or projection leaves its demand outstanding: the return reads it once (show).
    if (flight || projection) this.answeredBy = undefined;
    batch(() => {
      this.observedOwner.value = owner;
      this.projection.value = undefined;
      this.retireLaneFlights();
      if (this.rewind.peek().kind === "previewing") this.clearPreview();
    });
    projection?.cancel();
  }
  /**
   * No family is shown, or the shown one was read from the instance that answers now, so an action may rely on its
   * facts. Until the new instance's read replaces it, the actions hold (a background read, no words).
   */
  readonly qualified = computed(() => !this.family.value || this.acceptedFrom.value === this.observedOwner.value);
  overConnection(identity: "first" | "replaced" | "moved" | undefined): void {
    batch(() => {
      if (identity === "moved") for (const attempt of this.attempts.values()) this.retire(attempt);
      this.recoveryRevision.value++;
    });
  }
  private invocation(target?: BranchTarget): Invocation {
    this.scopeChanged(this.scope());
    this.ownerChanged(this.owner());
    return { owner: this.owner(), generation: this.ownerGeneration, epoch: this.projectionEpoch, view: this.currentView(), target: target ? { ...target } : undefined };
  }
  private visible(token: Invocation): boolean {
    return !!token.owner && token.owner === this.owner() &&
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
  private readonly graphCuts: RetainedMap<string, { family: BranchFamily; lanes: LaneReader; paths: Map<string, number>; windows: boolean }>;
  private readonly graphKey = signal<string | undefined>(undefined);
  private readonly graphCut = computed(() => {
    const key = this.graphKey.value;
    return key ? this.graphCuts.get(key) : undefined;
  });
  get lanes(): LaneReader { return this.graphCut.value?.lanes ?? this.emptyLanes; }
  readonly graphFamily = computed(() => this.graphCut.value?.family);
  /** The shown cut was read with message excerpts (history.window): a fact of the cut, kept while Core is away. */
  readonly windows = computed(() => this.graphCut.value?.windows === true);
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

  constructor(private readonly ops: Operations, private readonly budget: RetainedBudget, private readonly owner: () => string | undefined = () => "synthetic-owner", private readonly view?: () => string | undefined, private readonly historyWindow: () => boolean = () => true, private readonly operationEpoch: () => string | undefined = owner, private readonly scope: () => string | undefined = () => "synthetic-scope") {
    this.requests = new RetainedMap(budget, undefined, true);
    this.families = new RetainedMap(budget, undefined, true);
    this.graphCuts = new RetainedMap(budget);

  }

  /** Retire the lane reads in flight; what they already showed, and a failure they reported, stay. */
  private retireLaneFlights(): void {
    const old = this.laneCancel;
    this.laneCancel = new Cancel();
    this.queued.clear(); this.pending.clear();
    if (this.opening.peek().size) this.opening.value = new Set();
    old.cancel();
  }

  private retireLaneReads(): void {
    this.retireLaneFlights();
    this.failed.clear();
    if (this.openFailed.peek().size) this.openFailed.value = new Set();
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

  private admitGraph(family: BranchFamily, snapshots: readonly LaneSlice[], replace: boolean, paths: Map<string, number>, windows = true): boolean {
    const key = this.graphKey.peek();
    if (!key) return false;
    const { lanes, bytes } = this.lanes.projected(snapshots, replace);
    return this.graphCuts.set(key, { family, lanes, paths, windows }, retainedStringBytes(key) + retainedStringBytes(JSON.stringify(family)) + bytes + 64 * paths.size);
  }

  opened(id: string): number[] { return [...(this.disclosed.get(id) ?? [])].filter(o => this.lanes.nodeAt(id, o) !== undefined); }
  private get disclosedCount(): number { return [...this.disclosed.values()].reduce((n, set) => n + set.size, 0); }
  expansion(key: string) {
    const family = this.graphFamily.value;
    if (!family || !this.windows.value) return { kind: "unavailable" } as const;
    const row = this.rangeRows.value.get(key);
    if (row?.from === undefined || row.to === undefined) return { kind: "unavailable" } as const;
    const opening = this.opening.value;
    if (opening.has(key)) return { kind: "opening" } as const;
    // The lost connection blocks opening; the row keeps its action (the status bar names the connection).
    if (!this.observedOwner.value) return { kind: "lost" } as const;
    // A re-read of the family or its cut is a background read: the row holds its action and says nothing (Button README).
    if (!this.historyWindow() || this.projection.value || !this.graphCurrent.value) return { kind: "reading" } as const;
    if (opening.size) return { kind: "blocked" } as const;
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
    else if (typeof result !== "object" || readFailed(result)) fail();
  }

  want(need: LaneNeed): void {
    const key = needKey(need);
    const id = need.kind === "node" ? need.nodeId : this.lanes.nodeAt(need.threadId, need.start);
    if (!this.graphCurrent.peek() || !this.owner() || !this.historyWindow() || this.lanes.node(id) || this.failed.has(key) || this.pending.has(key)) return;
    this.queued.set(key, need);
    if (this.queued.size > LANE_QUEUE_MAX) this.queued.delete(this.queued.keys().next().value!);
    this.drain();
  }

  private drain(): void {
    const family = this.graphFamily.peek();
    if (!family || !this.graphCurrent.peek() || this.running || !this.owner()) return;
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
        } else if (readFailed(out.error)) fail();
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
    const result = out.ok ? await this.admit(family, id, cancel, out.value) : out.error;
    if (cancel.cancelled || family !== this.graphFamily.peek() || !this.graphCurrent.peek()) return;
    batch(() => {
      this.opening.value = new Set();
      // A read the lost connection ended or a retired read is no result: the row offers Show again, not a failure.
      if (typeof result === "object" && !readFailed(result)) return;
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
    const busy: OpError = { kind: "busy", diagnosticText: "Branch History staging does not fit the retained read budget" };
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
    this.answeredBy = undefined;
    this.acceptedFrom.value = undefined;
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
    const scope = this.scope();
    this.scopeChanged(scope);
    const owner = this.owner();
    this.ownerChanged(owner);
    if (scope === undefined) return;
    // Keyed by the data directory, not the instance: another instance of it is the same history (Studio issue 651).
    const key = JSON.stringify([scope, threadId]);
    if (this.familyKey.peek() !== key) {
      this.leave();
      batch(() => {
        this.families.select(new Set([key]));
        this.familyKey.value = key;
        this.familyState.value = { threadId, loading: false, error: undefined };
      });
    }
    if (this.graphShown && this.graphKey.peek() !== key) this.showGraph(key);
    if (!owner) return;
    const state = this.familyState.peek();
    // Before a first accepted family, a read starts the first load; after a refused one its failure stays (#659).
    if (this.flight) { this.flight.dirty = true; return this.flight.done; }
    const flight = { cancel: new Cancel(), dirty: false, done: Promise.resolve() };
    this.flight = flight;
    this.familyState.value = { ...this.familyState.peek(), loading: true };
    flight.done = this.runFamily(key, threadId, flight, owner);
    return flight.done;
  }

  private async runFamily(key: string, threadId: string, flight: NonNullable<Branches["flight"]>, owner: string): Promise<void> {
    try {
      do {
        flight.dirty = false;
        const out = await readWholeFamily(this.ops, this.ops.threadContext(threadId), flight.cancel, this.budget);
        if (this.flight !== flight) return;
        // A read the lost connection ended or a retired read is no result: nothing changes (#603 rule).
        if (!out.ok) {
          if (!readFailed(out.error)) { this.answeredBy = undefined; continue; }
          this.answeredBy = owner;
          this.familyState.value = { threadId, loading: false, error: out.error };
        } else {
          batch(() => {
            this.answeredBy = owner;
            const accepted = this.families.set(key, out.family, retainedStringBytes(key) + retainedStringBytes(JSON.stringify(out.family)));
            if (accepted) this.acceptedFrom.value = owner;
            this.familyState.value = { threadId, loading: false, error: accepted ? undefined : { kind: "busy", diagnosticText: "Family does not fit the retained read budget" } };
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
    const refused = () => { this.familyState.value = { ...this.familyState.peek(), error: { kind: "busy", diagnosticText: "Branch graph does not fit the retained read budget" } }; };
    if (!this.historyWindow()) { batch(() => { if (!this.admitGraph(family, [], true, new Map(), false)) refused(); }); return; }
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
        else this.familyState.value = { threadId, loading: false, error: { kind: "invalid_response", diagnosticText: "Branch path changed during read" } };
        return;
      }
      if (cut.error) {
        if (readFailed(cut.error)) this.familyState.value = { ...this.familyState.peek(), error: cut.error };
        else this.answeredBy = undefined;
        return;
      }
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

  /**
   * The route shows `threadId` (or nothing). Loss keeps everything shown; the return reads the family again once
   * unless the instance that answers now already answered it.
   */
  show(threadId: string | undefined, graph: boolean, nodeId?: string): void {
    const scope = this.scope(), owner = this.owner();
    this.scopeChanged(scope);
    this.ownerChanged(owner);
    const graphChanged = graph !== this.graphShown;
    this.graphShown = graph;
    if (scope === undefined || !threadId) { if (this.familyKey.peek()) this.leave(); return; }
    if (graphChanged && !graph) this.leaveGraph();
    const key = JSON.stringify([scope, threadId]);
    if (this.familyKey.peek() !== key || (owner && !this.flight && this.answeredBy !== owner)) void this.read(threadId);
    else if (graphChanged && graph) {
      this.showGraph(key);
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
    if (!this.qualified.peek() || this.state.peek().error || this.superseded(target) || (this.graphFamily.peek() && !this.currentPath(target.threadId))) return;
    if (!this.visible(token)) return;
    const previous = this.previewCancel;
    const cancel = this.previewCancel = new Cancel();
    previous.cancel();
    if (cancel !== this.previewCancel || !this.visible(token)) { cancel.cancel(); return; }
    this.rewind.value = { kind: "previewing" };
    if (cancel !== this.previewCancel || !this.visible(token)) { cancel.cancel(); return; }
    const out = await this.ops.threadRewindPreview(this.ops.threadContext(target.threadId), { node_id: target.nodeId }, { cancel });
    if (cancel !== this.previewCancel || cancel.cancelled || !this.visible(token)) return;
    if (!out.ok && !readFailed(out.error)) { this.rewind.value = { kind: "idle" }; return; }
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
    if (!this.visible(token) || !this.qualified.peek() || this.superseded(target) || this.state.peek().error || (this.graphFamily.peek() && !this.currentPath(target.threadId))) return;
    const draft = this.requestDraft(kind, target);
    const request = (text ?? draft).trim();
    const active = [...this.attempts.values()].find(a => a.kind === kind && a.running && a.state.kind === "branch_write" && sameTarget(target, a.target));
    if (active) return active.running;
    const attempt: BranchAttempt = {
      id: this.ops.localMutationKey(), kind, target: { ...target }, facts,
      state: { kind: "branch_write" },
    };
    this.attempts.set(attempt.id, attempt);
    return this.runOnce(attempt, () => this.write(attempt, token, false, { text: request, draft, consume: text === undefined || text === draft }));
  }

  heldActions() {
    this.recoveryRevision.value;
    const selected = this.target.value;
    const canWrite = !!this.owner();
    return [...this.attempts.values()].map(attempt => {
      const { id, kind, target, state } = attempt;
      const text = this.requests.get(id) ?? "";
      const running = !!attempt.running;
      if (state.kind === "checked_done") return {
        type: "result" as const, id, target, running, result: state.result,
      };
      if (state.kind !== "uncertain" && state.kind !== "ready" && state.kind !== "branch_not_sent") return undefined;
      const followUp = state.kind === "ready" || (state.kind === "uncertain" && state.followUp);
      const notSent = state.kind === "branch_not_sent";
      const choice = state.kind === "ready" ? canWrite ? "send" as const : undefined
        : state.kind === "uncertain" ? "check" as const
        : canWrite && sameTarget(selected, target) ? "restart" as const : undefined;
      return { type: "action" as const, id, kind, target, destination: attempt.destination, destinationTitle: attempt.destinationTitle,
        text, running, followUp, notSent, choice };
    }).filter(row => row !== undefined);
  }

  recover(id: string, discard = false): Promise<void> | undefined {
    const attempt = this.attempts.get(id);
    const action = this.heldActions().find(row => row.id === id);
    if (!attempt || action?.type !== "action" || attempt.running) return;
    if (discard) { this.retire(attempt); return; }
    if (!action.choice) return;
    if (action.choice === "check") return this.runOnce(attempt, () => this.check(attempt));
    const token = this.invocation(action.followUp ? undefined : attempt.target);
    return this.runOnce(attempt, () => this.write(attempt, token, action.followUp));
  }

  dismissResult(id: string): void {
    const attempt = this.attempts.get(id);
    if (attempt?.state.kind !== "checked_done" || attempt.running) return;
    if (!this.requests.get(id)) { this.retire(attempt); return; }
    attempt.state = { kind: "ready" };
    this.recoveryRevision.value++;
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
    const canSend = () => this.attempts.has(id) && this.visible(token)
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
    const epoch = this.operationEpoch();
    const receipt = epoch ? `${epoch}:${this.ops.localMutationKey()}` : undefined;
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
    const destination = attempt.destination;
    const args = { thread_id: target.threadId, node_id: target.nodeId };
    const out = !receipt || !canSend() ? { ok: false as const, error: { kind: "cancelled" as const, diagnosticText: "Write cancelled before dispatch" } }
      : followUp ? await this.ops.messageSend({ thread_id: destination!, text: this.requests.get(id)! }, receipt, dispatch)
      : kind === "fork" ? await this.ops.threadFork(args, receipt, dispatch)
      : await this.ops.threadRewind(args, receipt, dispatch);
    if (!this.attempts.has(id)) return;
    if (!dispatched || !receipt) {
      restoreProgress?.();
      if (fresh) this.retire(attempt);
      if (!out.ok && out.error.kind !== "cancelled") this.showFailure(attempt, token, followUp, out.error);
      return;
    }
    this.finish(attempt, token, followUp, out, receipt);
  }

  private async check(attempt: BranchAttempt): Promise<void> {
    const state = attempt.state;
    if (state.kind !== "uncertain") return;
    const { receipt, followUp } = state;
    const { target, kind } = attempt;
    const token = this.invocation(followUp ? undefined : target);
    const out = followUp ? await this.ops.sendReceipt(receipt, attempt.destination!)
      : kind === "fork" ? await this.ops.forkReceipt(receipt)
      : await this.ops.rewindReceipt(receipt, { thread_id: target.threadId, node_id: target.nodeId });
    // A receipt read never takes ownership. Only terminal proof can advance the row.
    if (this.attempts.has(attempt.id) && (out.ok || out.error.kind === "not_applied")) {
      this.finish(attempt, token, followUp, out, receipt, true);
    }
  }

  private finish(attempt: BranchAttempt, token: Invocation, followUp: boolean, out: Outcome<unknown>, receipt: string, checked = false): void {
    if (!out.ok) {
      if (!definiteRefusal(out.error)) attempt.state = { kind: "uncertain", followUp, receipt };
      else if (followUp) attempt.state = { kind: "ready" };
      else attempt.state = { kind: "branch_not_sent" };
      this.showFailure(attempt, token, followUp, out.error);
      return;
    }
    if (followUp) {
      this.retire(attempt);
      if (this.visible(token)) this.actionError.value = undefined;
      return;
    }
    const { kind, target } = attempt;
    let projection: BranchResult;
    if (kind === "fork") {
      const child = out.value as { thread_id: string; title: string };
      attempt.destination = child.thread_id;
      attempt.destinationTitle = child.title;
      projection = { kind: "done", threadId: child.thread_id, title: child.title };
    } else {
      attempt.destination = target.threadId;
      const facts = readRewind(out.value as Record<string, unknown>);
      facts.title ??= attempt.facts?.title;
      attempt.destinationTitle = facts.title;
      projection = { kind: "done", facts };
    }
    if (checked && !this.visible(token)) attempt.state = { kind: "checked_done", result: projection };
    else if (this.requests.get(attempt.id)) attempt.state = { kind: "ready" };
    else this.retire(attempt);
    if (!this.visible(token)) return;
    this.actionError.value = undefined;
    if (!this.visible(token)) return;
    if ("threadId" in projection) this.fork.value = projection;
    else this.rewind.value = projection;
    if (this.visible(token)) void this.read(this.state.peek().threadId ?? target.threadId);
  }

  private showFailure(attempt: BranchAttempt, token: Invocation, followUp: boolean, error: OpError): void {
    if (!this.visible(token)) return;
    if (!followUp) {
      if (attempt.kind === "fork") this.fork.value = { kind: "failed", error };
      else if (attempt.facts) this.rewind.value = { kind: "failed", error, target: attempt.target, facts: attempt.facts };
    }
    if (this.visible(token)) this.actionError.value = { operation: followUp ? "draft.submit" : attempt.kind === "fork" ? "thread.fork" : "thread.rewind", error };
  }
}
export type EditorPlace = "band" | "list";

export type MoveState = ({ kind: "idle" } | (
  | { kind: "picking"; threadId: string; title?: string; parentId?: string }
  | { kind: "preview"; threadId: string; parent: string }
  | { kind: "moving"; threadId: string; parent: string }
  | { kind: "moved"; threadId: string; parent: string }
  | { kind: "refused"; threadId: string; parent: string; error: OpError }) & { place: EditorPlace });

export type TagAction = { kind: "idle" } | { kind: "running" } | { kind: "missing"; targets: readonly string[] } | { kind: "failed"; error: OpError };

export interface TagDraft {
  id: number;
  place?: EditorPlace;
  action: TagAction;
  open: boolean;
  target: string | undefined;
  add: string[];
  remove: ReadonlySet<string>;
}

type SelectedThread = { title: string; archived: boolean };
type SelectionArchive = { kind: "pending" } | { kind: "result"; verb: "archive" | "unarchive"; confirmed: number; already: number };
type SelectionState = {
  session?: object;
  /** The open review's identity; closing and reopening the review makes a new one (Studio 640). */
  reviewing: object | undefined;
  descendants: boolean;
  selected: ReadonlyMap<string, SelectedThread>;
  archive?: SelectionArchive;
};

const notFound = (error: OpError) => error.kind === "owner" && error.code === "thread_not_found";

/** The delete preview of the IDs; a set Core answers not found is read once per ID. `settled`: every ID was answered. */
async function readGone(ops: Operations, ids: readonly string[]): Promise<{ gone: string[]; settled: boolean }> {
  if (ids.length > 1) {
    const out = await ops.threadDeleteSetPreview(ids);
    if (out.ok) return { gone: [], settled: true };
    if (!notFound(out.error)) return { gone: [], settled: false };
  }
  return readEach(ops, ids);
}

/** Only an ID for which Core itself answers `thread_not_found` counts as gone. At most LANE_CONCURRENCY reads are out. */
async function readEach(ops: Operations, ids: readonly string[]): Promise<{ gone: string[]; settled: boolean }> {
  const gone: string[] = [];
  let settled = true, next = 0;
  const reader = async () => {
    while (next < ids.length) {
      const id = ids[next++]!;
      const out = await ops.threadDeletePreview(ops.threadContext(id));
      if (!out.ok && notFound(out.error)) gone.push(id);
      else if (!out.ok) settled = false;
    }
  };
  await Promise.all(Array.from({ length: Math.min(LANE_CONCURRENCY, ids.length) }, reader));
  return { gone: ids.filter(id => gone.includes(id)), settled };
}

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
  readonly deletion = signal<{ threadId: string; title: string | undefined; rowKey?: string; opener: HTMLElement | null } | undefined>();
  private asking: UnconfirmedDelete | undefined;
  /** `deleteOutcome` outlives this scope: the page's delete failure and unconfirmed delete (#653, #666). */
  constructor(private readonly ops: Operations, readonly scope: ThreadActionScope, readonly deleteOutcome: ThreadDeleteOutcome) {}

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
        if (!accepted) return;
        this.changeSelection(session, state => {
          const selected = subtractSubmitted(state.selected, submitted, ids);
          return selected.size ? { ...state, selected, reviewing: state.reviewing === opening ? undefined : state.reviewing } : emptySelection();
        });
        this.deleteOutcome.deleted(ids);
      };
    });
  }

  /**
   * Asks Core about the held unconfirmed delete by the delete preview of its IDs (#666): once per call, never while
   * the same question is out. The answer is taken only for the record it was asked for.
   */
  checkUnconfirmed(): Promise<void> | undefined {
    const held = this.deleteOutcome.unconfirmed.peek();
    if (!held || this.asking === held) return;
    this.asking = held;
    return this.run(ops => readGone(ops, held.ids), ({ gone, settled }) => {
      this.deleteOutcome.answer(held, gone, settled);
      this.leave(gone);
    }).finally(() => { if (this.asking === held) this.asking = undefined; });
  }

  /**
   * After a set delete Core refused as stale or not found, each ID is read once and the gone ones leave (#666 step 5).
   * Returns the IDs that left: a changed selection is a new target, so only an unchanged one needs a new preview.
   */
  async readRefusedSet(ids: readonly string[]): Promise<readonly string[]> {
    let left: readonly string[] = [];
    await this.run(ops => readEach(ops, ids), ({ gone }) => { left = gone; this.leave(gone); });
    return left;
  }

  /** Threads Core answered not found leave the selection and the page, by the path an accepted delete takes. */
  private leave(gone: readonly string[]): void {
    if (!gone.length) return;
    const current = this.selectionState.peek();
    if (gone.some(id => current.selected.has(id))) {
      const selected = new Map([...current.selected].filter(([id]) => !gone.includes(id)));
      this.selectionState.value = selected.size ? { ...current, selected } : emptySelection();
    }
    this.deleteOutcome.deleted(gone);
  }

  archive(verb: "archive" | "unarchive", ids: string[], session: object | undefined, t: Translate): Promise<void> {
    const start = this.selectionFor(session);
    if (!start || !ids.length || ids.some(id => !start.selected.has(id)) || start.archive?.kind === "pending") return Promise.resolve();
    const attempt = { kind: "pending" } as const;
    const report = this.deleteOutcome.claimAction(`thread.${verb}`, ids);
    return this.run(ops => {
      this.selectionState.value = { ...start, archive: attempt };
      return verb === "archive" ? ops.threadArchive(ids, { descendants: start.descendants }) : ops.threadUnarchive(ids, { descendants: start.descendants });
    }, out => {
      const missing = out.ok ? out.value.not_found?.length ?? 0 : 0;
      report.settle(out.ok ? missing ? t("org.notFound", { n: missing }) : undefined : refusalWords(t, `thread.${verb}`, out.error, "band"));
      const state = this.selection.peek();
      if (state.archive !== attempt) return;
      if (!out.ok) { this.selectionState.value = { ...state, archive: undefined }; return; }
      const confirmed = (verb === "archive" ? out.value.archived : out.value.unarchived) ?? [];
      const already = out.value.already?.length ?? 0;
      const selected = subtractSubmitted(state.selected, start.selected, confirmed.filter(id => ids.includes(id)));
      const archive = confirmed.length || already || !missing ? { kind: "result" as const, verb, confirmed: confirmed.length, already } : undefined;
      this.selectionState.value = { ...state, selected, archive };
    });
  }

  pickParent(threadId: string, title?: string, parentId?: string, opener: HTMLElement | null = null, place: EditorPlace = "band"): void {
    this.moveOpener = opener;
    this.move.value = { kind: "picking", threadId, title, parentId, place };
  }

  previewMove(expected: Extract<MoveState, {kind: "picking"}>, parent: string): void {
    this.scope.admit(() => { if (this.move.peek() === expected) this.move.value = { kind: "preview", threadId: expected.threadId, parent, place: expected.place }; });
  }

  cancelMove(expected: MoveState): void {
    this.scope.admit(() => { if (this.move.peek() === expected) { this.moveOpener = null; this.move.value = { kind: "idle" }; } });
  }

  /** `closed` receives a failure that arrives after the picker closed: closing hid the move, not stopped it (Studio 635). */
  async confirmMove(expected: MoveState, closed: (error: OpError) => void, accepted?: () => void): Promise<void> {
    const m = this.move.peek();
    if (m !== expected || m.kind !== "preview") return;
    const attempt: MoveState = { ...m, kind: "moving" };
    await this.run(ops => { this.move.value = attempt; return ops.threadSetParent(m.threadId, m.parent); }, out => {
      if (out.ok) accepted?.();
      if (this.move.peek() !== attempt) {
        if (!out.ok) closed(out.error);
        return;
      }
      if (!out.ok) {
        this.move.value = { ...m, kind: "refused", error: out.error };
        return;
      }
      this.move.value = { ...m, kind: "moved" };
    });
  }

  private tagPresentation?: object;

  closeTags(draftId: number): void {
    this.scope.admit(() => {
      const draft = this.tagDraft.peek();
      if (draft.id !== draftId) return;
      this.tagPresentation = undefined;
      this.tagOpener = null;
      this.tagDraft.value = { ...draft, open: false, action: draft.action.kind === "running" ? draft.action : { kind: "idle" } };
    });
  }

  openTagsFor(threadId: string, opener: HTMLElement | null = null, place: EditorPlace = "band"): void {
    this.tagOpener = opener;
    this.tagPresentation = {};
    const draft = this.tagDraft.peek();
    if (draft.target === threadId) {
      const action = draft.action.kind === "running" ? draft.action : { kind: "idle" as const };
      this.tagDraft.value = { ...draft, open: true, place, action };
      return;
    }
    this.tagDraft.value = { id: draft.id + 1, action: { kind: "idle" }, open: true, place, target: threadId, add: [], remove: new Set() };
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

  /** A refusal belongs to the editor that sent it or to its captured outside surface, never to both. */
  async applyTags(draftId: number, closed: (error: OpError) => void, accepted?: () => void, missingAfterClose?: (ids: readonly string[]) => void): Promise<void> {
    const draft = this.editableTags(draftId);
    const id = draft?.target;
    if (!draft || !id || (draft.add.length === 0 && draft.remove.size === 0)) return;
    const presentation = this.tagPresentation;
    const remove = [...draft.remove];
    await this.run(ops => {
      this.tagDraft.value = { ...draft, action: { kind: "running" } };
      return ops.threadTag({ thread_ids: [id], ...(draft.add.length > 0 && { add: draft.add }), ...(remove.length > 0 && { remove }) });
    }, out => {
      const current = this.tagDraft.peek();
      const shown = presentation !== undefined && this.tagPresentation === presentation;
      if (!out.ok && !shown) closed(out.error);
      if (out.ok) {
        if (!out.value.not_found.length) accepted?.();
        else if (!shown) missingAfterClose?.(out.value.not_found);
      }
      if (current.id !== draft.id) return;
      if (!out.ok) {
        this.tagDraft.value = { ...current, action: shown ? { kind: "failed", error: out.error } : { kind: "idle" } };
      } else {
        const missing = out.value.not_found;
        this.tagDraft.value = { ...current, add: [], remove: new Set(),
          action: shown && missing.length ? { kind: "missing", targets: missing } : { kind: "idle" } };
      }
    });
  }
}
