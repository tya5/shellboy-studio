import { givenAnswerBytes } from "./given-answer";
import type { HistoryOffer } from "../../data/src/history-image";
import { mayFollowEdge } from "./scroll-intent";
import { coversSelectedTail, planReplyRows, replyCommitted, ViewportPlanner, type PlannedReplyRow } from "./viewport-planner";
import type { ReadCache, ReadRef } from "../../data/src/read-cache";
import type { RetainedBudget } from "../../data/src/retained-budget";
import { HistoryBodies, RetainedBodies } from "./history-bodies";
import { MAX_HISTORY_ROWS, type HistoryWindowInput } from '../../data/src/history-input';
import { conversationIdentityEqual, savedAttemptIds, type ConversationIdentity, type ConversationSemanticInput } from "./conversation-input";
import type { ThreadHandle } from "../../data/src/store";
import { projectHistoryWindowItems } from './conversation-items';
import type { HistoryBody } from "../../data/src/protocol";
import { AcceptedView, makeConversationPublication, type AcceptedCapability, type AcceptedPublication, type PublicationReason } from "./accepted-view";
import { composeConversationDisplayPlan, conversationCohortKey, type ConversationDisplayPlan } from './conversation-display-plan';
// The long-thread reader's model (docs/design/long-threads.md): positional windows of a Thread's
// path held in bounded buckets, a measured scroll space over one loaded run, and adjacent reads.
// It stops at an unloaded edge. It knows no pixels except the heights it is told, and never walks the history.
import { batch, signal } from "@preact/signals-core";
import { Cancel, type HistoryItem, type HistoryWindowArgs, type HistoryWindowResult, type OpError, type Outcome, HISTORY_WINDOW_EXCERPT_CHARS } from "../../data/src";

import { admitsBucketPlacement, Bucket, mergeHistoryItem, ordinalOf, projectResidentViewport, residentRange, stageBucketPage, transitionOlderPage, WINDOW_NODES } from "./window-bucket-page";
export { WINDOW_NODES };
/** Window reads running at once (a tail or verify read is one more). */
export const READS_IN_FLIGHT = 2;
/** Fast scrolling must pause this long before a window is requested. */
export const PAUSE_MS = 80;

export type WindowReadArgs = Omit<HistoryWindowArgs, "thread_id">;
export interface WindowReader {
  read(args: WindowReadArgs, cancel: Cancel): Promise<Outcome<HistoryWindowInput>>;
}
export interface WindowOptions {
  answerAdmission?: ReturnType<typeof import("./given-answer").givenAnswerAdmission>;
  historyImages?: () => boolean;
  bodyStore?: RetainedBodies;
  budget: RetainedBudget;
  cache: ReadCache;
  scope: string;
  deferInitialRead?: boolean;
  ownerPlacement?: () => boolean;
  /** Schedules the viewport pause and returns its canceller. */
  setTimer: (fn: () => void, ms: number) => () => void;
}

function sameReplyRows(a: readonly PlannedReplyRow[] | undefined, b: readonly PlannedReplyRow[] | undefined): boolean {
  if (a === b) return true;
  if ((a?.length ?? 0) !== (b?.length ?? 0)) return false;
  return (a ?? []).every((row, index) => row.nodeId === b![index]!.nodeId && row.ordinal === b![index]!.ordinal && row.writing === b![index]!.writing);
}

const sameReply = (a: WindowAcceptedSnapshot['observedReply'], b: WindowAcceptedSnapshot['observedReply']): boolean =>
  a === b || !!a && !!b && a.reply_id === b.reply_id && a.position.revision === b.position.revision && a.position.ordinal === b.position.ordinal;

export interface WindowAcceptedSnapshot {
  readonly displayPlan?: ConversationDisplayPlan;
  readonly ownerPlacement?: boolean;
  readonly placement?: HistoryWindowResult["placement"];
  readonly changeCursor?: string;
  readonly outstandingReplyId?: string;
  readonly observedReply?: NonNullable<NonNullable<HistoryWindowResult["placement"]>["live"]>;
  readonly savedReply?: WindowAcceptedSnapshot["observedReply"];
  readonly replyRows?: readonly PlannedReplyRow[];
  /** Uncommitted Writing slots, shown in this cut or not; only planReplyRows writes them. */
  readonly heldReplies?: readonly PlannedReplyRow[];
  /** Held replies whose saved prefix waits for the same-ID body hydration. */
  readonly replyBodies?: readonly string[];
  readonly selectedTail?: boolean;
  readonly promotedReply?: string;
  readonly canonicalInput?: import("./conversation-input").CanonicalHistoryInput;
  readonly generation: number; readonly epoch: number; readonly disposed: boolean;
  readonly rows: readonly HistoryItem[]; readonly range: Readonly<{ first: number; last: number }> | undefined;
  readonly total: number; readonly revision: number | undefined; readonly pending: boolean;
}
export interface WindowScrollRequest { readonly id: object; readonly target: number }
export type WindowStatus = "loading" | "ready" | "error";
export interface Anchor {
  ordinal: number;
  nodeId: string | undefined;
  /** Pixels the viewport top lies below the top of the anchor row. */
  offset: number;
}

/** The scroll offset that keeps the anchor row where it was after rows above it changed height. */
export const correctedScrollTop = (scrollTop: number, anchorOffsetBefore: number, anchorOffsetAfter: number): number =>
  scrollTop + (anchorOffsetAfter - anchorOffsetBefore);

type BorrowedBucket = { ref: ReadRef<Bucket>; unpin?: () => void; unlisten: () => void };

class WindowBuckets extends Map<number, BorrowedBucket> {
  bucket(index: number): Bucket | undefined { return this.get(index)?.ref.peek(); }
}

/** Sparse measurements: storage and all scans are bounded by the held windows, not total. */
class Heights {
  readonly h = new Map<number, number>();
  set(i: number, v: number): boolean {
    if (this.h.get(i) === v) return false;
    this.h.set(i, v);
    return true;
  }
  clear(i: number): void { this.h.delete(i); }
  offsetOf(i: number, first: number): number {
    let sum = 0;
    for (const [ordinal, height] of this.h) if (ordinal >= first && ordinal < i) sum += height;
    return sum;
  }
}

/** The saved rows a cut shows: its History revision and saved range. Live text and Writing rows are not part of it. */
const savedViewport = (snapshot: WindowAcceptedSnapshot): string => JSON.stringify([snapshot.revision, snapshot.range?.first, snapshot.range?.last]);

function revisionRelation(candidate: number, current: number | undefined): "uninitialized" | "same" | "newer" | "older" {
  if (current === undefined) return "uninitialized";
  return candidate === current ? "same" : candidate > current ? "newer" : "older";
}

function revisionIsCurrentOrNewer(candidate: number, current: number | undefined): boolean {
  const relation = revisionRelation(candidate, current);
  return relation === "uninitialized" || relation === "same" || relation === "newer";
}

type AdoptedBeforeRead = { handle: ThreadHandle; epoch: number; ids: ReadonlySet<string> };
type PreparedConversationPublication = { retiring?: ReadonlySet<string>; replacement: boolean; publication: AcceptedPublication<WindowAcceptedSnapshot, import("./conversation-input").ConversationIdentity>; binding: { handle: ThreadHandle; threadId: string; epoch: number } };

type SavedTail = { revision: number; total: number };
type SavedViewport = SavedTail & { anchor: Anchor; range: { first: number; last: number } };


const viewportScope = Symbol("history.viewport");
export const savedReadingPlace = (cache: ReadCache, thread: string) => cache.find<SavedViewport>(viewportScope, thread);
export const forgetReadingPlace = (cache: ReadCache, thread: string) => cache.invalidateKey(viewportScope, thread);

export class ConversationWindow {
  readonly bodies: HistoryBodies;
  private reader: WindowReader;
  private readonly setTimer: (fn: () => void, ms: number) => () => void;
  private readonly budget: RetainedBudget;
  private readonly cache: ReadCache;
  private readonly scope: string;
  private buckets = new WindowBuckets();
  private heights = new Heights();
  private revision: number | undefined;
  private invalidated = false;
  private tailKnown: { ordinal: number; nodeId: string } | undefined;
  private epoch = 0;
  private ownerPaused = false;
  private ownerNeedsCut = false;
  private disposed = false;
  private inflight = new Map<number, { cancel: Cancel }>();
  private failed = new Set<number>();
  private tailCancel: Cancel | undefined;
  private readonly deferredInputReads = new Map<string, Cancel>();
  private tailAgain = false;
  private tailFailed = false;
  private verifying = false;
  private stopTimer: (() => void) | undefined;
  private viewTop = 0;
  private viewHeight = 0;
  private wanted = new Set<number>();
  private installingPage = false;
  private lastAnchor: Anchor | undefined;
  private scrollRequest: number | undefined;
  private scrollHandle: WindowScrollRequest | undefined;
  private readonly ownerPlacement?: () => boolean;
  private acceptedGeneration = 0;
  private acceptedInput?:{ref:WindowAcceptedSnapshot;identity:ConversationSemanticInput["identity"]};
  private conversationInputOwner: ((snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[], retiring?: ReadonlySet<string>) => ConversationSemanticInput) | undefined;
  private currentThread?: { handle: ThreadHandle; threadId: string; epoch: number };
  readonly acceptedView = new AcceptedView<WindowAcceptedSnapshot>({
    generation: 0, epoch: 0, disposed: false, rows: [], range: undefined,
    total: 0, revision: undefined, pending: true,
  });
  private readonly visibleRequestDemand = signal<{ generation: number; ids: ReadonlySet<string> }>();
  get measuredRequestNodes() { return this.visibleRequestDemand.value; }

  setVisibleRequestNodes(snapshot: WindowAcceptedSnapshot, ids: readonly string[]): void {
    if (!this.acceptedView.isCurrent(snapshot)) return;
    const next = new Set(ids);
    const prior = this.visibleRequestDemand.peek();
    if (prior?.generation === snapshot.generation && prior.ids.size === next.size && ids.every(id => prior.ids.has(id))) return;
    this.visibleRequestDemand.value = { generation: snapshot.generation, ids: next };
  }

  /**
   * The saved rows the viewport showed when measured, with the saved range of that cut. A publication that keeps the
   * revision and the saved range (a live frame) keeps it; one that changes either retires it until the viewport is
   * measured again (Studio issue 750).
   */
  private readonly branchRangeDemand = signal<{ saved: string; demand: import("./history-branch-marks").HistoryViewportRange }>();
  get measuredBranchRange() { return this.branchRangeDemand.value?.demand; }

  setVisibleBranchRange(snapshot: WindowAcceptedSnapshot, demand: import("./history-branch-marks").HistoryViewportRange | undefined): void {
    if (!this.acceptedView.isCurrent(snapshot)) return;
    const next = demand && { saved: savedViewport(snapshot), demand };
    if (JSON.stringify(this.branchRangeDemand.peek()) === JSON.stringify(next)) return;
    this.branchRangeDemand.value = next;
  }

  private restoringViewport?: SavedViewport & { recovery?: boolean };
  private jumping = false;
  get pendingNavigation(): boolean { return this.jumping; }

  /** Bumped on every change a screen must redraw for. */
  readonly version = signal(0);
  readonly status = signal<WindowStatus>("loading");
  readonly error = signal<string | OpError | undefined>(undefined);
  readonly diagnostic=signal<Readonly<{reason:'input-bound'|'invalid-input'|'cyclic-input'|'publication-rejected';generation:number;revision:number|undefined;ownerEpoch:number;at:number}>|undefined>(undefined);
  /** At the newest node with the view at the bottom: new rows keep it there. */
  readonly viewportPlanner = new ViewportPlanner();
  readonly following = this.viewportPlanner.followingState;
  /** Rows exist past what is shown, while not following: offer the jump to the newest. */
  readonly newer = signal(false);
  /** The path was rewritten (compaction, rewind, prune) and the view re-read. */
  readonly pathChanged = signal(false);
  total = 0;

  private readonly answerAdmission: WindowOptions["answerAdmission"];
  private readonly historyImages?: () => boolean;

  constructor(reader: WindowReader, options: WindowOptions) {
    this.answerAdmission = options.answerAdmission;
    this.historyImages = options.historyImages;
    this.ownerPlacement = options.ownerPlacement;
    this.budget = options.budget;
    this.cache = options.cache;
    this.scope = options.scope;
    this.bodies = new HistoryBodies(options.bodyStore ?? new RetainedBodies(this.budget));
    this.reader = { read: async (args, cancel) => {
      const out = await reader.read(args, cancel);
      if (!this.disposed && !out.ok && out.error.kind === "invalid_response") {
        const ref = this.acceptedView.peek(), reason = out.error.reason;
        this.diagnostic.value = Object.freeze({ reason: reason === "input-bound" || reason === "cyclic-input" ? reason : "invalid-input", generation: ref.generation, revision: ref.revision, ownerEpoch: this.epoch, at: Date.now() });
      }
      if (!out.ok || cancel.cancelled || !this.answerAdmission) return out;
      const items = await this.answerAdmission.page(out.value.items, this.heldItems(), cancel);
      return { ...out, value: out.value.withItems(items) };
    } };
    this.setTimer = options.setTimer;
    if (!options.deferInitialRead) void this.readTail();
  }

  // ---- reading what's held ----

  get readsInFlight(): number {
    return this.inflight.size + (this.tailCancel || this.verifying ? 1 : 0);
  }
  get windowsHeld(): number {
    return this.buckets.size;
  }
  get measurementsHeld(): number { return this.heights.h.size; }
  itemAt(i: number): HistoryItem | undefined {
    return this.buckets.bucket(Math.floor(i / WINDOW_NODES))?.items[i % WINDOW_NODES];
  }
  /** Items in the render range that are held, ascending. */
  rangeItems(): HistoryItem[] {
    return this.residentViewport().rows;
  }

  private residentViewport() {
    const buckets = this.buckets;
    return projectResidentViewport(this.total, this.lastAnchor?.ordinal, buckets.keys(), index => buckets.bucket(index));
  }
  /** Saved items in the bounded reader, including outside the rendered run. */
  heldItems(): HistoryItem[] {
    return [...this.buckets.keys()].sort((a, b) => a - b)
      .flatMap(index => (this.buckets.bucket(index)?.items ?? []).filter(item => !!item));
  }
  /** Held items with shell executions, wherever they are (for finding a selected step). */
  heldSteps(): HistoryItem[] {
    return this.heldItems().filter(item => (item.executions?.length ?? 0) > 0);
  }
  isLoaded(i: number): boolean {
    return this.itemAt(i) !== undefined;
  }
  heightOf(i: number): number {
    return this.heights.h.get(i) ?? 0;
  }
  offsetOf(i: number): number {
    const range = this.renderRange();
    return range ? this.heights.offsetOf(Math.max(range.first, Math.min(i, range.last + 1)), range.first) : 0;
  }
  totalHeight(): number {
    return this.offsetOf(this.total);
  }
  locate(y: number): number {
    const range = this.renderRange();
    if (!range) return 0;
    let top = 0;
    let lastVisible = range.first;
    for (let i = range.first; i <= range.last; i++) {
      const height = this.heightOf(i);
      if (height > 0) {
        lastVisible = i;
        if (top + height > y) return i;
        top += height;
      }
    }
    return lastVisible;
  }
  /** The contiguous loaded run around the current anchor, or the newest loaded run. */
  renderRange(buckets = this.buckets, candidate = this.lastAnchor?.ordinal, total = this.total): { first: number; last: number } | undefined {
    return residentRange(total, candidate, buckets.keys(), index => buckets.bucket(index));
  }
  /** The scroll offset as last told or corrected. */
  get scrollTop(): number {
    return this.viewTop;
  }
  /** The scroll offset to apply after a redraw, once. */
  takeScroll(): number | undefined {
    const s = this.scrollRequest;
    this.scrollRequest = undefined;
    return s;
  }

  /** Capture without consuming. A new accepted generation invalidates old plans. */
  peekScroll(ref: WindowAcceptedSnapshot): WindowScrollRequest | undefined {
    if (this.disposed || !this.acceptedView.isCurrent(ref) || ref.epoch !== this.epoch || this.scrollRequest === undefined) return;
    if (!this.scrollHandle || this.scrollHandle.target !== this.scrollRequest)
      this.scrollHandle = Object.freeze({ id: Object.freeze({}), target: this.scrollRequest });
    return this.scrollHandle;
  }
  /** Callback-free consumption leaves the accepted reference and epoch unchanged. */
  consumeScroll(ref: WindowAcceptedSnapshot, id: object): boolean {
    if (this.disposed || !this.acceptedView.isCurrent(ref) || ref.epoch !== this.epoch || !this.scrollHandle || this.scrollHandle.id !== id || this.scrollHandle.target !== this.scrollRequest) return false;
    this.scrollRequest = undefined;
    this.scrollHandle = undefined;
    return true;
  }


  // ---- the viewport ----

  anchor(scrollTop: number): Anchor {
    const ordinal = this.locate(scrollTop);
    return { ordinal, nodeId: this.itemAt(ordinal)?.node_id, offset: scrollTop - this.offsetOf(ordinal) };
  }
  scrollFor(a: Anchor): number {
    return this.offsetOf(a.ordinal) + a.offset;
  }

  /** Semantic evidence only: an unloaded edge cannot reattach the viewport. */
  viewportMayFollow(ref: WindowAcceptedSnapshot): boolean {
    if (this.jumping || this.total === 0) return true;
    return mayFollowEdge(ref.range?.last === this.total - 1, !!this.tailCancel || this.verifying || this.tailAgain, this.following.peek());
  }

  /** Tell what shows. Cancels reads that left the margin now; requests what entered it after a pause. */
  view(scrollTop: number, clientHeight: number, atBottom: boolean, viewport?: { ordinal: number | undefined; totalHeight: number; range?: WindowAcceptedSnapshot["range"]; previousFollowing?: boolean }): void {
    if (this.disposed) return;
    const wasFollowing = viewport?.previousFollowing ?? this.following.peek();
    if (this.jumping && atBottom) return; // keep the old reading position until the target window arrives
    // A second detach cancels the read, not the deferred hint.
    if (!atBottom && (this.jumping || (wasFollowing && this.newer.peek()))) {
      this.jumping = false;
      this.tailCancel?.cancel();
      this.tailCancel = undefined;
      this.verifying = false;
      this.tailAgain = false;
    }
    const moved = this.viewTop !== scrollTop || this.viewHeight !== clientHeight;
    this.viewTop = scrollTop;
    this.viewHeight = clientHeight;
    if (this.total === 0) return;
    if (viewport?.ordinal !== undefined && this.isLoaded(viewport.ordinal)) {
      this.lastAnchor = { ordinal: viewport.ordinal, nodeId: this.itemAt(viewport.ordinal)?.node_id, offset: 0 };
    } else if (viewport?.previousFollowing === undefined) this.lastAnchor = this.anchor(scrollTop);
    const now = viewport?.range ?? this.renderRange();
    if (!now) return;
    // Pixels cannot navigate across an unloaded gap. Run switches are explicit and bump version.
    // The scroller's end is the path's end: trailing nodes that draw nothing have no height to reach.
    // Missing tail evidence is not a user detach and cannot create follow intent.
    const pendingTail = !!this.tailCancel || this.verifying || this.tailAgain;
    const managed = viewport?.previousFollowing !== undefined;
    const follow = managed ? atBottom : atBottom && mayFollowEdge(now.last === this.total - 1, pendingTail, wasFollowing);
    if (follow !== wasFollowing) {
      if (!managed) this.viewportPlanner.submit(follow ? "reattach" : "detach");
      if (follow && this.newer.peek()) void this.readTail(this.historyImages?.());
    }
    this.updateBucketPins();
    const r = now;
    const wanted = new Set<number>();
    for (let b = Math.floor(r.first / WINDOW_NODES); b <= Math.floor(r.last / WINDOW_NODES); b++) wanted.add(b);
    // Adjacent windows are prefetched before the reader reaches an unloaded edge.
    const nearStart = r.first > 0 && scrollTop <= clientHeight;
    const nearEnd = r.last + 1 < this.total && scrollTop + 2 * clientHeight >= (viewport?.totalHeight ?? this.totalHeight());
    if (nearStart && !follow) wanted.add(Math.floor((r.first - 1) / WINDOW_NODES));
    else if (nearEnd) wanted.add(Math.floor((r.last + 1) / WINDOW_NODES));
    const sameWanted = wanted.size === this.wanted.size && [...wanted].every((b) => this.wanted.has(b));
    for (const b of this.failed) if (!wanted.has(b)) this.failed.delete(b);
    this.wanted = wanted;
    for (const [b, read] of this.inflight)
      if (!wanted.has(b)) {
        read.cancel.cancel();
        this.inflight.delete(b);
      }
    if (this.stopTimer && !moved && sameWanted) return;
    this.stopTimer?.();
    this.stopTimer = this.setTimer(() => {
      this.stopTimer = undefined;
      this.pump();
    }, PAUSE_MS);
  }

  /** An upward gesture against a fitting loaded edge reads once without detaching follow. */
  requestOlder(): void {
    if (this.disposed || this.jumping) return;
    const range = this.renderRange();
    if (!range || range.first === 0) return;
    this.wanted.add(Math.floor((range.first - 1) / WINDOW_NODES));
    this.pump();
  }

  /** A row was measured. Rows above the anchor changing height move the scroll offset, not the text. */
  measure(changes: readonly (readonly [number, number])[]): void {
    this.applyHeights(() => {
      let any = false;
      for (const [i, h] of changes) if (this.isLoaded(i) && Number.isFinite(h) && h >= 0 && this.heights.set(i, h)) any = true;
      return any;
    });
  }

  /** A live child changed layout; the screen remains the sole owner of DOM scroll writes. */
  layoutChanged(): void { if (!this.disposed) this.version.value++; }

  /** A committed append owns exactly one new saved row, never a replacement. */
  applyHistoryImage(offer: HistoryOffer): boolean {
    const prior = this.acceptedView.peek(), capability = this.acceptedView.currentCapability;
    const binding = this.currentThread;
    const nodeId = offer.row.node_id!;
    if (this.ownerNeedsCut || !this.historyImages?.() || !binding || binding.epoch !== binding.handle.liveEpoch()
      || !this.acceptedView.isCurrent(prior) || !prior.changeCursor || !this.following.peek()
      || !coversSelectedTail(prior) || this.tailCancel || this.verifying || this.invalidated
      || prior.revision !== offer.baseRevision || prior.total + 1 !== offer.total
      || prior.rows.at(-1)?.node_id !== offer.predecessor || prior.rows.some(row => row.node_id === nodeId)) return false;
    const end = offer.end;
    if (end ? end.outcome !== "adopted" || end.reply_id !== nodeId : prior.outstandingReplyId === nodeId) return false;
    if (prior.total - (prior.range?.first ?? 0) !== prior.rows.length) return false;
    const row = this.answerAdmission ? this.answerAdmission.image(offer.row, this.heldItems()) : offer.row;
    if (!row) return false;
    const rows = Object.freeze([...prior.rows, row].slice(-MAX_HISTORY_ROWS));
    const first = prior.total + 1 - rows.length;
    const range = { first, last: offer.total - 1 };
    const draft = this.snapshotForSelection({ generation: this.nextAcceptedGeneration(), epoch: this.epoch,
      rows, range, total: offer.total, revision: offer.revision, pending: false });
    const snapshot = { ...draft, changeCursor: prior.changeCursor, promotedReply: end?.reply_id,
      outstandingReplyId: prior.outstandingReplyId === end?.reply_id ? undefined : prior.outstandingReplyId };
    const positions = new Map<string, number>();
    const buckets = new Map<number, Bucket>();
    for (const [indexInCut, row] of rows.entries()) {
      const ordinal = first + indexInCut;
      if (!row.node_id || ordinalOf(row) !== ordinal || positions.has(row.node_id)) return false;
      positions.set(row.node_id, ordinal);
      const index = Math.floor(ordinal / WINDOW_NODES);
      let bucket = buckets.get(index);
      if (!bucket) { bucket = new Bucket(); buckets.set(index, bucket); }
      bucket.items[ordinal % WINDOW_NODES] = row;
      bucket.filled++;
    }
    const staged = this.prepareAccepted(snapshot, capability, false);
    if (!staged || !this.commitSelectedPublication(staged, buckets, positions, prior, capability, () => {
      this.tailKnown = { ordinal: range.last, nodeId };
      this.lastAnchor = undefined;
      for (const ordinal of this.heights.h.keys()) if (ordinal < range.first) this.heights.clear(ordinal);
      this.scrollRequest = Number.MAX_SAFE_INTEGER;
      this.newer.value = false;
    })) return false;
    this.updateBucketPins();
    this.version.value++;
    return true;
  }

  /** Called after hints for this Thread. At the bottom this reads the last window only. */
  changed(): void {
    if (this.disposed) return;
    this.failed.clear();
    if (!this.following.peek() && !this.restoringViewport) this.newer.value = true;
    this.tailAgain = true;
    this.drainTailHint();
  }

  /** Jump to the newest: follow again and read the end. */
  jumpToEnd(): void {
    this.stopTimer?.();
    this.stopTimer = undefined;
    this.wanted.clear();
    for (const read of this.inflight.values()) read.cancel.cancel();
    this.inflight.clear();
    forgetReadingPlace(this.cache, this.scope);
    this.viewportPlanner.submit("jump");
    this.jumping = true;
    if (this.restoringViewport) {
      this.restoringViewport = undefined;
      this.tailCancel?.cancel();
      this.tailCancel = undefined;
      this.tailAgain = false;
    }
    this.scrollRequest = undefined;
    void this.readTail();
    this.bump();
  }

  retry(): void {
    if (this.restoringViewport) {
      this.tailAgain = true;
      this.drainTailHint();
      return;
    }
    if (this.tailFailed) { this.tailFailed = false; this.jumpToEnd(); return; }
    this.failed.clear();
    if (this.status.peek() === "error" && this.total === 0) void this.readTail();
    this.pump();
  }

  /** Retire the reader and its borrowers before any late callback can use the old view. */
  dispose(remember = true): void {
    if (this.disposed) return;
    if (!remember || (this.revision !== undefined && this.following.peek() && !this.restoringViewport)) forgetReadingPlace(this.cache, this.scope);
    else if (!this.restoringViewport && this.revision !== undefined && this.lastAnchor && !this.following.peek()) {
      const range = this.renderRange();
      if (range) this.cache.storeLocal(viewportScope, this.scope, { anchor: this.lastAnchor, range, revision: this.revision, total: this.total });
    }
    this.disposed = true;
    batch(() => {
      this.conversationInputOwner = undefined;
      this.conversationCommit = undefined;
      this.currentThread = undefined;
      this.acceptedInput = undefined;
      this.visibleRequestDemand.value = undefined;
      this.branchRangeDemand.value = undefined;
      this.reader = { read: async () => ({ ok: false, error: { kind: "cancelled", diagnosticText: "Reader disposed" } }) };
      for (const bucket of this.buckets.values()) this.releaseBucket(bucket);
      this.buckets.clear();
      this.heights = new Heights();
      this.viewportPlanner.release();
      this.wanted.clear();
      this.failed.clear();
      this.scrollRequest = this.scrollHandle = undefined;
      this.lastAnchor = this.tailKnown = undefined;
      this.restoringViewport = undefined;
      this.total = 0;
      this.bodies.dispose();
      this.acceptedView.dispose({ generation: this.acceptedGeneration, epoch: this.epoch, disposed: true,
        rows: [], range: undefined, total: 0, revision: undefined, pending: false });
      this.stopTimer?.();
      this.stopTimer = undefined;
      this.cancelAll();
    });
  }

  // ---- reads ----

  private cancelAll(): void {
    for (const read of this.deferredInputReads.values()) read.cancel();
    this.deferredInputReads.clear();
    for (const r of this.inflight.values()) r.cancel.cancel();
    this.inflight.clear();
    this.tailCancel?.cancel();
    this.tailCancel = undefined;
  }

  isCurrentThread(handle: ThreadHandle): boolean {
    const current = this.currentThread;
    return !!current && current.handle === handle && current.threadId === handle.threadId && current.epoch === handle.liveEpoch();
  }

  bindCurrentThread(handle: ThreadHandle): boolean {
    const current = this.currentThread;
    if (current && (current.handle !== handle || current.threadId !== handle.threadId || current.epoch !== handle.liveEpoch())) {
      this.currentThread = undefined;
      return false;
    }
    this.currentThread = { handle, threadId: handle.threadId, epoch: handle.liveEpoch() };
    return true;
  }

  /** Suspend owner reads without revoking the selected Thread's displayed cut. */
  pauseOwner(): void {
    if (this.ownerPaused) return;
    this.ownerPaused = this.ownerNeedsCut = true;
    this.epoch++;
    this.verifying = this.tailAgain = this.jumping = false;
    this.scrollRequest = this.scrollHandle = undefined;
    this.stopTimer?.();
    this.stopTimer = undefined;
    this.cancelAll();
    this.bodies.reconcile(() => undefined);
  }

  /** Ask for the full typed node in isolation; a whole window can defer it again. */
  private demandDeferredInputs(snapshot: WindowAcceptedSnapshot): void {
    if (this.disposed || !this.ownerReadReady || !this.acceptedView.isCurrent(snapshot)) return;
    const inputs = [...(snapshot.displayPlan?.localRegion.deferredInputs?.values() ?? [])];
    const keys = new Set(inputs.map(({ nodeId, row }) => JSON.stringify([nodeId, row.operationId])));
    for (const [key, read] of this.deferredInputReads) if (!keys.has(key)) {
      read.cancel();
      this.deferredInputReads.delete(key);
    }
    for (const { nodeId, row } of inputs) {
      const key = JSON.stringify([nodeId, row.operationId]);
      if (this.deferredInputReads.has(key)) continue;
      const ordinal = snapshot.rows.find(node => node.node_id === nodeId)?.selection?.ordinal;
      if (ordinal === undefined) continue;
      const cancel = new Cancel();
      this.deferredInputReads.set(key, cancel);
      const epoch = this.epoch, capability = this.acceptedView.currentCapability;
      void this.reader.read({ ordinal, expect_node_id: nodeId, before: 0, after: 0, items: true }, cancel).then(out => {
        if (!out.ok || cancel.cancelled || this.disposed || this.ownerNeedsCut || epoch !== this.epoch
          || capability !== this.acceptedView.currentCapability) return;
        const current = this.acceptedView.peek(), page = out.value;
        const own = [...(current.displayPlan?.localRegion.deferredInputs?.values() ?? [])]
          .some(input => input.nodeId === nodeId && input.row.operationId === row.operationId);
        const [node] = page.items;
        const resident = this.itemAt(ordinal);
        if (!own || !this.acceptedView.isCurrent(current)
          || !current.rows.some(row => row.node_id === nodeId && row.selection?.ordinal === ordinal)
          || page.items.length !== 1 || node?.node_id !== nodeId || node.selection?.ordinal !== ordinal || node.kind !== "user"
          || !node.items?.length || resident?.node_id !== nodeId || resident.items !== null) return;
        // A targeted read qualifies this body, not the selected cut's placement facts.
        const { items_unavailable_reason: _deferred, ...metadata } = resident;
        this.installBucketPage(stageBucketPage(this.bucketPageState(), [{ ...metadata, items: node.items }]), () => this.bump(capability));
      }).finally(() => {
        if (this.deferredInputReads.get(key) === cancel) this.deferredInputReads.delete(key);
      });
    }
  }

  get ownerReadReady(): boolean { return !this.ownerNeedsCut; }

  resumeOwner(handle: ThreadHandle): boolean {
    if (!this.ownerPaused && this.isCurrentThread(handle)) return false;
    if (this.currentThread?.handle !== handle) return false;
    this.pauseOwner();
    this.currentThread = { handle, threadId: handle.threadId, epoch: handle.liveEpoch() };
    this.ownerPaused = false;
    void this.refreshSelection(0, "rewrite");
    return true;
  }

  private conversationCommit?: (snapshot: WindowAcceptedSnapshot) => void;

  bindConversationInput(capture: (snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[], retiring?: ReadonlySet<string>) => ConversationSemanticInput, committed?: (snapshot: WindowAcceptedSnapshot) => void): boolean {
    if (this.disposed || this.conversationInputOwner) return false;
    this.conversationCommit = committed;
    this.conversationInputOwner = capture;
    return true;
  }

  captureConversationInput(snapshot: WindowAcceptedSnapshot, replacement?: readonly import("../../data/src/handoff").HandoffRecord[], retiring?: ReadonlySet<string>): ConversationSemanticInput {
    if (!this.conversationInputOwner) throw new Error('ConversationWindow requires a typed input binding');
    return this.conversationInputOwner(snapshot, replacement, retiring);
  }

  /** A semantic source change uses the same constructor as an arriving history cut. */
  refreshConversationInput(ref: WindowAcceptedSnapshot, identify?: () => ConversationIdentity): boolean {
    const capability=this.acceptedView.currentCapability;
    if(this.disposed||this.ownerNeedsCut||!this.acceptedView.isCurrent(ref))return false;
    const prior=this.acceptedInput;
    // Published text or a completed body hydration can change membership; plan before composing.
    const planned = this.planReplies(ref, ref.rows, ref.heldReplies, ref.replyRows?.find(row => row.writing)?.nodeId, ref.promotedReply);
    const sameMembership = sameReplyRows(planned.replyRows, ref.replyRows) && sameReplyRows(planned.heldReplies, ref.heldReplies)
      && planned.promotedReply === ref.promotedReply;
    // A declared reply is the cut's settlement obligation even before its text is admitted.
    const sameFacts = sameMembership && planned.outstandingReplyId === ref.outstandingReplyId
      && sameReply(planned.observedReply, ref.observedReply);
    if (sameFacts && prior?.ref === ref && identify && conversationIdentityEqual(prior.identity, identify())) return true;
    const input=this.captureConversationInput(planned);
    if(sameFacts&&prior?.ref===ref&&conversationIdentityEqual(prior.identity,input.identity))return true;
    const generation=this.nextAcceptedGeneration();
    const old = prior?.ref === ref ? prior.identity : undefined;
    const retained = sameMembership && old && old.rows === input.identity.rows && old.revision === input.identity.revision
      && old.scope === input.identity.scope && old.current === input.identity.current
      && (!ref.ownerPlacement || old.records === input.identity.records)
      ? ref.displayPlan : undefined;
    const staged=this.prepareCaptured({...planned,generation},capability,input,'bump',false,retained);
    if(!staged||!this.acceptedView.isCurrent(ref)||capability!==this.acceptedView.currentCapability)return false;
    return staged ? this.commitAccepted(staged) : false;
  }

  private prepareCaptured(snapshot: WindowAcceptedSnapshot, capability: AcceptedCapability, input: ConversationSemanticInput, reason: PublicationReason, replacement = false, retained?: ConversationDisplayPlan): PreparedConversationPublication | undefined {
    const exactReply = snapshot.ownerPlacement ? Object.freeze({
      arriving: snapshot.replyRows?.find(row => row.writing)?.nodeId,
      saved: snapshot.promotedReply,
    }) : undefined;
    const displayPlan = composeConversationDisplayPlan({ generation: snapshot.generation, revision: snapshot.revision,
      capability, rows: snapshot.rows, firstOrdinal: snapshot.range?.first, canonicalProjection: input.canonicalProjection, projection: input.projection,
      userDecision: input.decision, scope: input.scope, coverage: input.coverage, exactReply }, retained, this.acceptedView.peek().displayPlan).plan;
    const binding = this.currentThread;
    if (!binding) return undefined;
    const lease = {
      capability,
      isCurrent: () => input.isCurrent() && !this.disposed && this.currentThread?.handle === binding.handle
        && this.currentThread.threadId === binding.threadId && this.currentThread.epoch === binding.epoch
        && binding.handle.liveEpoch() === binding.epoch,
    };
    const publication = makeConversationPublication({ ...snapshot, canonicalInput: input.canonicalInput, displayPlan }, reason, lease, input.identity);
    return { publication, binding, replacement };
  }

  private adoptedBeforeTailRead(): AdoptedBeforeRead | undefined {
    const binding = this.currentThread;
    if (this.ownerPlacement?.() || !binding || !this.following.peek()) return;
    const ids = new Set(binding.handle.handoff.peek().filter(record => record.adopted && record.replyId === undefined).map(record => record.attemptId));
    if (ids.size) return { handle: binding.handle, epoch: binding.epoch, ids };
  }

  private prepareAccepted(snapshot: WindowAcceptedSnapshot, capability: AcceptedCapability, ownerRead: boolean, adopted?: AdoptedBeforeRead): PreparedConversationPublication | undefined {
    const replacement = ownerRead ? this.currentThread?.handle.captureHandoffReplacement() : undefined;
    const binding = this.currentThread;
    const qualified = adopted && adopted.handle === binding?.handle && adopted.epoch === binding.epoch
      && this.following.peek() && (snapshot.total === 0 || snapshot.range?.last === snapshot.total - 1) ? adopted : undefined;
    const candidate = this.prepareCaptured(snapshot, capability, this.captureConversationInput(snapshot, replacement, qualified?.ids), ownerRead ? "read" : "bump", replacement !== undefined);
    return candidate && { ...candidate, retiring: qualified?.ids };
  }

  private commitAccepted(candidate: PreparedConversationPublication, afterCommit: () => void = () => {}): boolean {
    const { publication, binding, replacement, retiring } = candidate;
    let published = false;
    batch(() => {
      published = this.acceptedView.publish(publication, snapshot => {
        if (replacement) binding.handle.commitHandoffReplacement();
        if (snapshot.ownerPlacement) {
          for (const record of binding.handle.handoff.peek()) {
            if (record.replyId && replyCommitted(snapshot.rows, record.replyId, this.hydrated)) {
              binding.handle.releaseAcceptedHandoff(record.key);
            }
          }
        }
        if (!snapshot.ownerPlacement) {
          const savedAttempts = savedAttemptIds(snapshot.rows);
          for (const record of binding.handle.handoff.peek()) {
            if (record.replyId === undefined && (savedAttempts.has(record.attemptId) || (record.adopted && retiring?.has(record.attemptId)))) binding.handle.releaseAcceptedHandoff(record.key);
          }
        }
        afterCommit();
        this.conversationCommit?.(snapshot);
      });
      const ref = this.acceptedView.peek();
      if (published && this.branchRangeDemand.peek()?.saved !== savedViewport(ref)) this.branchRangeDemand.value = undefined;
      if (published && ref === publication.snapshot && publication.inputIdentity) this.acceptedInput = { ref, identity: publication.inputIdentity };
      if (!published) this.diagnostic.value = Object.freeze({ reason: 'publication-rejected', generation: ref.generation, revision: ref.revision, ownerEpoch: this.epoch, at: Date.now() });
    });
    if (published) this.demandDeferredInputs(publication.snapshot);
    return published;
  }

  private commitSelectedPublication(candidate: PreparedConversationPublication, buckets: Map<number, Bucket>, positions: ReadonlyMap<string, number>, expected: WindowAcceptedSnapshot, capability: AcceptedCapability, geometry: () => void): boolean {
    if (this.disposed || capability !== this.acceptedView.currentCapability || !this.acceptedView.isCurrent(expected)) return false;
    return this.commitAccepted(candidate, () => {
      this.bodies.reconcile(position => positions.get(position.nodeId));
      for (const bucket of this.buckets.values()) this.releaseBucket(bucket);
      this.buckets = new WindowBuckets();
      this.total = candidate.publication.snapshot.total;
      this.revision = candidate.publication.snapshot.revision;
      for (const [index, bucket] of buckets) this.storeBucket(index, bucket);
      this.invalidated = false;
      geometry();
    });
  }

  private nextAcceptedGeneration(): number { return ++this.acceptedGeneration; }

  private snapshotForSelection(selection: Pick<WindowAcceptedSnapshot, 'generation'|'epoch'|'rows'|'range'|'total'|'revision'|'pending'>,
    canonicalInput?: WindowAcceptedSnapshot['canonicalInput'], page?: HistoryWindowResult): WindowAcceptedSnapshot {
    const prior = this.acceptedView.peek();
    const held = prior.epoch === selection.epoch && prior.revision === selection.revision ? prior.placement : undefined;
    // Stage the cut on the candidate, never on a request that might fail publication.
    const next = page?.revision === selection.revision ? page?.placement : undefined;
    const placement = page ? next : held;
    const sameOwner = prior.epoch === selection.epoch && (!next || prior.placement?.instance_id === next.instance_id || prior.placement === undefined);
    const sameSelection = sameOwner && prior.revision === selection.revision;
    const previousReply = sameSelection ? prior.observedReply : undefined;
    const previousSaved = sameSelection ? prior.savedReply : undefined;
    const terminal = next?.terminal;
    const live = next?.live;
    const observedReply = live && live.reply_id !== terminal?.reply_id ? live
      : terminal && terminal.reply_id === previousReply?.reply_id ? undefined : previousReply;
    const savedReply = terminal?.state === 'saved' && terminal.position
      ? { reply_id: terminal.reply_id, position: terminal.position }
      : terminal && terminal.reply_id === previousSaved?.reply_id ? undefined : previousSaved;
    // A path revision invalidates positions, not the obligation to settle a reply.
    const outstanding = sameOwner ? prior.outstandingReplyId : undefined;
    const outstandingReplyId = outstanding && terminal?.reply_id !== outstanding
      ? outstanding : live && live.reply_id !== terminal?.reply_id ? live.reply_id : undefined;
    const selectedTail = coversSelectedTail(selection);
    // The terminal query can still name an older reply than the one presented.
    const presented = sameOwner ? prior.replyRows?.find(row => row.writing)?.nodeId : undefined;
    const changeCursor = page?.change_cursor ?? (sameSelection ? prior.changeCursor : undefined);
    const promoted = sameSelection && selection.rows.some(row => row.node_id === prior.promotedReply) ? prior.promotedReply : undefined;
    return this.planReplies({ ...selection, changeCursor, rows: canonicalInput?.rows ?? selection.rows, canonicalInput, ownerPlacement: this.ownerPlacement?.(), placement, outstandingReplyId, observedReply, savedReply, selectedTail, disposed: false },
      selection.rows, prior.heldReplies, presented, promoted);
  }

  /** Tracked read: a completed same-ID body hydration re-runs the composition that planned the tail. */
  private readonly hydrated = (nodeId: string): boolean => {
    const body = this.bodies.get(nodeId);
    return body?.text !== undefined && !body.loading && body.error === undefined && body.continuation === undefined;
  };

  /**
   * The one reply-membership step for an accepted cut, a published-text change and a completed
   * same-ID body hydration: the
   * accepted placement facts on `snapshot` meet the handoff text held now.
   */
  private planReplies(snapshot: WindowAcceptedSnapshot, rows: readonly HistoryItem[], held: WindowAcceptedSnapshot['heldReplies'],
    presented: string | undefined, promoted: string | undefined): WindowAcceptedSnapshot {
    const receipt = snapshot.placement?.terminal;
    const records = this.currentThread?.handle.handoff.peek() ?? [];
    const admitted = new Set(records.flatMap(record => record.replyId && record.text ? [record.replyId] : []));
    // Core's declaration frame places the streaming reply at the cut's revision with no read (#538).
    const declared = snapshot.revision === undefined ? undefined : [...records].reverse().find(record => record.replyId !== undefined
      && record.replyId !== receipt?.reply_id && record.status === 'streaming' && record.position?.revision === snapshot.revision);
    const observedReply = declared ? { reply_id: declared.replyId!, position: declared.position! } : snapshot.observedReply;
    const outstandingReplyId = snapshot.outstandingReplyId ?? declared?.replyId;
    const membership = planReplyRows({ ...snapshot, rows }, { saved: snapshot.savedReply, live: observedReply, admitted,
      held, previousNode: presented, receiptNode: receipt?.state === 'saved' ? receipt.reply_id : undefined, hydrated: this.hydrated });
    return { ...snapshot, observedReply, outstandingReplyId, replyRows: membership.rows, heldReplies: membership.held, replyBodies: membership.bodies, promotedReply: membership.saved ?? promoted };
  }

  private bump(capability: AcceptedCapability = this.acceptedView.currentCapability, ownerRead = false, afterCommit?: () => void, adopted?: AdoptedBeforeRead, page?: HistoryWindowResult): void {
    if (this.disposed || this.ownerNeedsCut || capability !== this.acceptedView.currentCapability) return;
    const viewport = { ...this.residentViewport(), total: this.total, revision: this.revision,
      pending: this.status.peek() === "loading" };
    const epoch = this.epoch, generation = this.nextAcceptedGeneration();
    const accepted = this.acceptedView.peek(), { rows } = viewport;
    const canonicalInput = accepted.canonicalInput && accepted.revision === this.revision
      && accepted.rows.length === rows.length && accepted.rows.every((row, index) => row === rows[index])
      ? accepted.canonicalInput : undefined;
    const snapshot = this.snapshotForSelection({ ...viewport, generation, epoch }, canonicalInput, page);
    const staged = this.prepareAccepted(snapshot, capability, ownerRead, adopted);
    if (staged && !this.disposed && epoch === this.epoch && generation === this.acceptedGeneration) {
      if (this.commitAccepted(staged, afterCommit)) this.version.value++;
    }
  }

  private async refreshSelection(minimumRevision: number, mode: "range" | "rewrite" | "follow" = "range"): Promise<void> {
    const rewrite = mode === "rewrite", reconcileTail = mode === "follow";
    if(this.disposed || this.ownerPaused)return;
    this.invalidated ||= rewrite || reconcileTail || minimumRevision !== this.revision;
    if(this.tailCancel||this.verifying)return;
    const expected=this.acceptedView.peek(),capability=this.acceptedView.currentCapability,epoch=this.epoch;
    if(!this.acceptedView.isCurrent(expected))return;
    const startIdentity=this.acceptedInput?.ref===expected?this.acceptedInput.identity:undefined;
    const follow=this.following.peek(),cancel=new Cancel();this.tailCancel=cancel;
    const binding = this.currentThread;
    const scopeCurrent = () => {
      const current = this.currentThread;
      return !reconcileTail || !!binding && !!current && current.handle === binding.handle
        && current.threadId === binding.threadId && current.epoch === binding.epoch && binding.handle.liveEpoch() === binding.epoch;
    };
    let owner=expected;
    const semanticOwnerCurrent=()=>{
      const accepted=this.acceptedView.peek(),input=this.acceptedInput;
      return !!startIdentity && input?.ref === accepted && conversationIdentityEqual(startIdentity, input.identity);
    };
    const captureResponseOwner=()=>{
      const accepted=this.acceptedView.peek();
      const sameCanonical=accepted===expected || accepted.canonicalInput !== undefined && accepted.canonicalInput === expected.canonicalInput
        && accepted.revision === expected.revision && accepted.epoch === expected.epoch
        && capability === this.acceptedView.currentCapability;
      if (!scopeCurrent() || !sameCanonical) return false;
      if (reconcileTail) {
        if (accepted.total !== expected.total || accepted.range?.first !== expected.range?.first
          || accepted.range?.last !== expected.range?.last || accepted.changeCursor !== expected.changeCursor) return false;
      } else if (accepted !== expected && !semanticOwnerCurrent()) return false;
      owner=accepted; return true;
    };
    const readOwnerCurrent=()=>{
      const state={disposed:this.disposed,cancelled:cancel.cancelled,tailCurrent:this.tailCancel===cancel,epochMatch:this.epoch===epoch,capMatch:this.acceptedView.currentCapability===capability,refCurrent:scopeCurrent()&&this.acceptedView.isCurrent(owner)};
      const ok=!state.disposed&&!state.cancelled&&state.tailCurrent&&state.epochMatch&&state.capMatch&&state.refCurrent;
      return ok;
    };
    const adopted = this.adoptedBeforeTailRead();
    const range=expected.range,rows:HistoryItem[]=[];
    let revision:number|undefined,total:number|undefined;
    let placementPage: HistoryWindowResult | undefined;
    const restore = this.restoringViewport;
    const anchor = follow ? this.tailKnown : restore?.anchor ?? this.lastAnchor ?? this.anchor(this.viewTop);
    let anchorLost = false;
    try{
      if (rewrite) {
        const before = WINDOW_NODES / 2;
        const around = { before: follow ? WINDOW_NODES - 1 : before, after: follow ? 0 : before - 1, excerpt_chars: HISTORY_WINDOW_EXCERPT_CHARS, items: true } as const;
        // The old accepted view remains mounted until this replacement is qualified.
        const read = async (position: WindowReadArgs) => {
          const out = await this.reader.read({ ...around, ...position }, cancel);
          if (captureResponseOwner() && readOwnerCurrent()) return out;
          if (!this.disposed && !cancel.cancelled && this.tailCancel === cancel && this.epoch === epoch && capability === this.acceptedView.currentCapability) this.tailAgain = true;
        };
        let out = anchor?.nodeId && !(follow && this.ownerNeedsCut) ? await read({ node_id: anchor.nodeId }) : await read({});
        if (!out) return;
        if (!out.ok && anchor?.nodeId && !(follow && this.ownerNeedsCut) && out.error.kind === "owner" && out.error.code === "cursor_expired") {
          anchorLost = true;
          const details = out.error.details as { total?: unknown; revision?: unknown } | undefined;
          const count = details?.total;
          out = await read(!follow && typeof count === "number" && Number.isSafeInteger(count) && count > 0
            ? { ordinal: Math.min(anchor.ordinal, count - 1) } : {});
          if (out?.ok && out.value.revision !== details?.revision) return;
        } else if (out.ok && anchor?.nodeId && !(follow && this.ownerNeedsCut)) {
          const page = out.value;
          if (!page.items.some(row => row.node_id === anchor.nodeId)) return;
          if (follow && page.items.at(-1)?.selection?.ordinal !== page.total - 1) {
            out = await read({});
            if (out?.ok && out.value.revision !== page.revision) return;
          }
        }
        if (!out) return;
        if (!out.ok) { if (out.error.kind !== "cancelled") this.fail(out.error); return; }
        if (out.value.revision < minimumRevision) return;
        ({ revision, total } = out.value);
        placementPage = out.value;
        rows.push(...out.value.items);
      } else {
        if(!follow&&(!range||range.last-range.first+1>expected.rows.length))return;
        const first=follow?0:range!.first,last=follow?0:range!.last;
        for(let ordinal=first;ordinal<=last;ordinal+=2*WINDOW_NODES){
          const args:WindowReadArgs=follow?{before:WINDOW_NODES-1,after:0,excerpt_chars:HISTORY_WINDOW_EXCERPT_CHARS,items:true}:
            {ordinal,before:0,after:Math.min(2*WINDOW_NODES-1,last-ordinal),expect_node_id:expected.rows[ordinal-first]?.node_id,excerpt_chars:HISTORY_WINDOW_EXCERPT_CHARS,items:true};
          const out=await this.reader.read(args,cancel);
          if(!captureResponseOwner()||!readOwnerCurrent()){
            // A same-lifetime publication (e.g. a Work change) superseded the start ref: the newer cut is still owed.
            if(!this.disposed&&!cancel.cancelled&&this.tailCancel===cancel&&this.epoch===epoch&&capability===this.acceptedView.currentCapability)this.tailAgain=true;
            return;
          }
          if (!out.ok) {
            if (!reconcileTail && out.error.kind === "owner" && out.error.code === "cursor_expired") {
              this.tailCancel = undefined;
              void this.refreshSelection(minimumRevision, "rewrite");
            } else if (out.error.kind !== "cancelled") this.error.value = out.error;
            return;
          }
          const page=out.value;
          if(page.revision<minimumRevision||revision!==undefined&&(revision!==page.revision||total!==page.total))return;
          revision=page.revision;total=page.total;
          if (page.placement || reconcileTail) placementPage = page;
          const begin=follow?Math.max(0,page.total-WINDOW_NODES):ordinal;
          const end=follow?page.total-1:Math.min(last,ordinal+2*WINDOW_NODES-1);
          if(page.items.length!==Math.max(0,end-begin+1))return;
          rows.push(...page.items);
        }
      }
      if(!captureResponseOwner()||!readOwnerCurrent()||revision===undefined||total===undefined)return;
      // An upward gesture during the owned latest read is not permission to navigate away.
      if(follow&&!this.following.peek()){this.newer.value=true;this.tailAgain ||= this.ownerNeedsCut;return;}
      const cursor={revision,total};
      const firstOrdinal = rewrite ? rows[0]?.selection?.ordinal ?? 0 : follow ? Math.max(0,total-WINDOW_NODES) : range!.first;
      const lastOrdinal = rewrite ? rows.at(-1)?.selection?.ordinal ?? -1 : follow ? total-1 : range!.last;
      if (rewrite && ((!rows.length && total > 0) || lastOrdinal >= total || (follow && lastOrdinal !== total - 1))) return;
      if (rewrite && !follow && this.lastAnchor?.nodeId !== undefined && this.lastAnchor.nodeId !== anchor?.nodeId) {
        this.tailAgain = true;
        return;
      }
      // Validate and compose from the one bounded plain capture, then retain those exact rows.
      const held = new Map(this.heldItems().map(row => [row.node_id, row]));
      const selected=Object.freeze(rows.map(row => mergeHistoryItem(held.get(row.node_id), row, !this.ownerNeedsCut)));
      if (selected.length !== Math.max(0, lastOrdinal - firstOrdinal + 1)) return;
      const positions = new Map<string, number>();
      for (const [index, row] of selected.entries()) {
        const ordinal = firstOrdinal + index;
        if (!row.node_id || positions.has(row.node_id) || row.selection?.ordinal !== ordinal) return;
        positions.set(row.node_id, ordinal);
      }
      const commitExpected=owner;
      if (placementPage?.placement && owner.epoch === epoch && owner.placement?.instance_id === placementPage.placement.instance_id
        && owner.placement.read_sequence > placementPage.placement.read_sequence) return;
      const generation=this.nextAcceptedGeneration();
      const snapshot=this.snapshotForSelection({generation,epoch,rows:selected,range:selected.length?{first:firstOrdinal,last:lastOrdinal}:undefined,
        total:cursor.total,revision:cursor.revision,pending:false},undefined,placementPage);
      const staged=this.prepareAccepted(snapshot,capability,true,adopted);
      if(!staged||!readOwnerCurrent()||generation!==this.acceptedGeneration||follow&&!this.following.peek())return;
      const replacement=new Map<number,Bucket>();
      for(const row of selected){const ordinal=row.selection!.ordinal!,index=Math.floor(ordinal/WINDOW_NODES);
        let bucket=replacement.get(index);if(!bucket){bucket=new Bucket();replacement.set(index,bucket);}
        bucket.items[ordinal%WINDOW_NODES]=row;bucket.filled++;
      }
      const old={buckets:this.buckets,total:this.total,revision:this.revision,tailKnown:this.tailKnown,lastAnchor:this.lastAnchor,heights:this.heights,scroll:this.scrollRequest,
        inflight:new Map(this.inflight),wanted:this.wanted};
      const nextHeights = new Heights();
      const saved = new Map<string, { row: HistoryItem; height: number }>();
      for (const [ordinal, height] of old.heights.h) {
        const row = old.buckets.bucket(Math.floor(ordinal / WINDOW_NODES))?.items[ordinal % WINDOW_NODES];
        if (row?.node_id) saved.set(row.node_id, { row, height });
      }
      for (const row of selected) {
        const prior = saved.get(row.node_id!);
        if (prior && prior.row.kind === row.kind) nextHeights.set(row.selection!.ordinal!, prior.height);
      }
      const nextTailKnown=selected.at(-1)?.node_id?{nodeId:selected.at(-1)!.node_id!,ordinal:lastOrdinal}:undefined;
      const recovered = rewrite && !follow ? selected.find(row => row.node_id === anchor?.nodeId) : undefined;
      const nearest = rewrite && !follow && !recovered && selected.length ? Math.min(Math.max(anchor?.ordinal ?? firstOrdinal, firstOrdinal), lastOrdinal) : undefined;
      const nextLastAnchor = follow ? undefined : !rewrite ? old.lastAnchor : recovered
        ? { ordinal: ordinalOf(recovered)!, nodeId: recovered.node_id, offset: anchor && "offset" in anchor ? anchor.offset : 0 }
        : nearest === undefined ? undefined : { ordinal: nearest, nodeId: selected[nearest - firstOrdinal]?.node_id, offset: 0 };
      if(!readOwnerCurrent()||this.acceptedView.peek()!==commitExpected||this.acceptedGeneration!==generation||capability!==this.acceptedView.currentCapability) {
        return;
      }
      if (!this.commitSelectedPublication(staged,replacement,positions,commitExpected,capability,()=>{
        this.ownerNeedsCut = false;
        if (restore && this.restoringViewport === restore) {
          forgetReadingPlace(this.cache, this.scope);
          this.restoringViewport = undefined;
        }
        this.heights=nextHeights; this.tailKnown=nextTailKnown; this.lastAnchor=nextLastAnchor;
        this.scrollRequest = follow ? Number.MAX_SAFE_INTEGER : rewrite && nextLastAnchor ? this.scrollFor(nextLastAnchor) : old.scroll;
        if (rewrite && !follow && this.scrollRequest !== undefined) this.viewTop = this.scrollRequest;
        if (follow && !this.tailAgain) this.newer.value = false;
      })) return;
      this.updateBucketPins();
      if(this.buckets===old.buckets||this.disposed||capability!==this.acceptedView.currentCapability)return;
        for(const [index,read] of old.inflight)if(this.inflight.get(index)===read){read.cancel.cancel();this.inflight.delete(index);}
      if((rewrite || follow&&this.following.peek())&&this.wanted===old.wanted)this.wanted.clear();this.failed.clear();
      if(follow&&!this.following.peek())this.scrollRequest=undefined;
      if (anchorLost) this.pathChanged.value = true;

      this.status.value = 'ready';
      this.error.value = undefined;
      this.jumping = false; this.version.value++;
    }finally{
      if(this.tailCancel===cancel){
        this.tailCancel=undefined;
        this.drainTailHint();this.pump();
      }
    }
  }

  private complete(b: number): boolean {
    const held = this.buckets.bucket(b);
    return held !== undefined && held.filled >= Math.min(WINDOW_NODES, this.total - b * WINDOW_NODES);
  }

  private pump(): void {
    if (this.disposed || this.ownerNeedsCut || this.total === 0 || this.verifying) return;
    const center = Math.floor(this.locate(this.viewTop + this.viewHeight / 2) / WINDOW_NODES);
    const todo = [...this.wanted]
      .filter((b) => b * WINDOW_NODES < this.total && !this.complete(b) && !this.inflight.has(b) && !this.failed.has(b))
      .sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
    for (const b of todo) {
      if (this.inflight.size >= READS_IN_FLIGHT) break;
      this.admitBucket(b);
    }
  }

  private admitBucket(b: number, request?: WindowReadArgs): boolean {
    // Pump, deferred retry and all other callers share this owner-level two-bucket gate.
    if (this.disposed || this.ownerNeedsCut || this.inflight.has(b) || this.inflight.size >= READS_IN_FLIGHT) return false;
    const epoch = this.epoch, capability = this.acceptedView.currentCapability;
    const cancel = new Cancel();
    this.inflight.set(b, { cancel });
    void this.runBucket(b, request, cancel, epoch, capability);
    return true;
  }
  private async runBucket(b: number, request: WindowReadArgs | undefined, cancel: Cancel, epoch: number, capability: AcceptedCapability): Promise<void> {
    if (!request) {
      const ref = this.cache.find<Bucket>(this.scope, this.bucketKey(b));
      if (ref && (ref.peek()?.filled ?? 0) >= Math.min(WINDOW_NODES, this.total - b * WINDOW_NODES)) {
        const bucket = ref.peek()!;
        const page = this.answerAdmission && await this.answerAdmission.page(bucket.items.filter(row => row !== undefined), this.heldItems(), cancel);
        if (this.disposed || cancel.cancelled || capability !== this.acceptedView.currentCapability || epoch !== this.epoch || this.inflight.get(b)?.cancel !== cancel) return;
        this.inflight.delete(b);
        if (page?.some(row => row !== bucket.items[ordinalOf(row)! % WINDOW_NODES])) {
          const updated = new Bucket();
          for (const row of page) {
            const slot = ordinalOf(row)! % WINDOW_NODES;
            updated.items[slot] = mergeHistoryItem(this.buckets.bucket(b)?.items[slot], row);
          }
          updated.filled = page.length;
          this.storeBucket(b, updated);
        } else this.attachBucket(b, ref);
        this.updateBucketPins();
        this.bump(capability);
        return;
      }
    }
    const out = await this.reader.read(
      request ?? { ordinal: b * WINDOW_NODES, before: 0, after: WINDOW_NODES - 1, excerpt_chars: HISTORY_WINDOW_EXCERPT_CHARS, items: true },
      cancel,
    );
    const current = !this.disposed && capability === this.acceptedView.currentCapability && epoch === this.epoch && this.inflight.get(b)?.cancel === cancel;
    if (!out.ok) {
      if (!current) return;
      this.inflight.delete(b);
      if (out.error.kind === "owner" && out.error.code === "cursor_expired") void this.verify();
      else if (out.error.kind !== "cancelled") {
        this.failed.add(b);
        this.status.value = this.total === 0 ? "error" : this.status.peek();
        this.error.value = out.error;
      }
      this.pump();
      return;
    }
    const decision = transitionOlderPage({ accepted: this.acceptedView.peek(), epoch: this.epoch,
      ...this.bucketPageState(), revision: this.revision }, { current, page: out.value });
    if (decision.kind === "retired") return;
    this.inflight.delete(b);
    if (decision.kind === "verify") {
      void this.verify(); // the reply may predate or follow a rewrite; check before trusting it
      return;
    }
    if (decision.kind === "accept") {
      this.installBucketPage(decision.staged, () => this.bump(capability, true, undefined, undefined, out.value));
    }
    if (capability !== this.acceptedView.currentCapability || epoch !== this.epoch || this.disposed) return;
    this.pump();
  }

  /** The last node read still sits at its position, so everything before it is unchanged. */
  private async verify(): Promise<void> {
    if (this.verifying || this.disposed) return;
    const known = this.tailKnown;
    if (!known) return this.readTail(true);
    this.verifying = true;
    const epoch = this.epoch, capability = this.acceptedView.currentCapability;
    const cancel = new Cancel();
    this.tailCancel?.cancel();
    this.tailCancel = cancel;
    const out = await this.reader.read({ ordinal: known.ordinal, before: 0, after: 0, expect_node_id: known.nodeId, excerpt_chars: HISTORY_WINDOW_EXCERPT_CHARS, items: true }, cancel);
    if (this.disposed || capability !== this.acceptedView.currentCapability || epoch !== this.epoch || this.tailCancel !== cancel) return;
    this.verifying = false;
    this.tailCancel = undefined;
    if (!out.ok) {
      if (out.error.kind === "owner" && (out.error.code === "cursor_expired" || out.error.code === "path_changed")) {
        void this.refreshSelection(this.revision ?? 0, "rewrite"); return;
      }
      else if (out.error.kind !== "cancelled") this.fail(out.error);
      return;
    }
    const relation = revisionRelation(out.value.revision, this.revision);
    if (relation === "older") {
      this.drainTailHint();
      this.pump();
      return;
    }
    if (relation === "newer") { void this.refreshSelection(out.value.revision); return; }
    this.revision = out.value.revision;
    this.setTotal(out.value.total);
    // Verification is evidence, not navigation to an evicted tail island.
    if (this.isLoaded(known.ordinal)) this.install(out.value, capability);
    if (capability !== this.acceptedView.currentCapability || epoch !== this.epoch || this.disposed) return;
    this.drainTailHint();
    this.pump();
  }

  /** The newest window; once nodes are known, only what follows the last one known, checked against it. */
  private async readTail(latest = false): Promise<void> {
    if (this.disposed || this.ownerPaused) return;
    if (this.ownerNeedsCut) return this.refreshSelection(0, "rewrite");
    if (this.tailCancel || this.verifying) {
      this.tailAgain = true;
      return;
    }
    const known = this.tailKnown;
    // The hint can evict the manifest while its replacement request is held.
    if (this.revision === undefined && !this.jumping && !this.restoringViewport) {
      const saved = savedReadingPlace(this.cache, this.scope)?.peek();
      if (saved) this.restoringViewport = { ...saved };
    }
    const viewport = this.restoringViewport;
    if (viewport) { this.lastAnchor = viewport.anchor; this.viewportPlanner.submit("restore"); }
    const args: WindowReadArgs = viewport
      ? { ordinal: viewport.anchor.ordinal, before: WINDOW_NODES / 2, after: WINDOW_NODES / 2 - 1, expect_node_id: viewport.anchor.nodeId, excerpt_chars: HISTORY_WINDOW_EXCERPT_CHARS, items: true }
      : known && !latest
      ? { ordinal: known.ordinal, before: 0, after: 2 * WINDOW_NODES - 1, expect_node_id: known.nodeId, excerpt_chars: HISTORY_WINDOW_EXCERPT_CHARS, items: true }
      : { before: WINDOW_NODES - 1, after: 0, excerpt_chars: HISTORY_WINDOW_EXCERPT_CHARS, items: true };
    const epoch = this.epoch, capability = this.acceptedView.currentCapability;
    const cancel = new Cancel();
    this.tailCancel = cancel;
    // The binding must be in place before a warm selection can publish.
    if (this.revision === undefined) await Promise.resolve();
    if (cancel.cancelled || this.disposed) return;
    const saved = this.revision === undefined ? this.cachedSelection(viewport)?.window : undefined;
    const adopted = this.adoptedBeforeTailRead();

    const out = saved ? { ok: true as const, value: this.answerAdmission
      ? { ...saved, items: [...await this.answerAdmission.page(saved.items, [], cancel)] } : saved }
      : await this.reader.read(args, cancel);
    if (this.disposed || capability !== this.acceptedView.currentCapability || epoch !== this.epoch || this.tailCancel !== cancel) return;
    this.tailCancel = undefined;
    if (!out.ok) {
      if (out.error.kind === "owner" && (out.error.code === "cursor_expired" || out.error.code === "path_changed")) {
        if (viewport) viewport.recovery = true;
        void this.refreshSelection(this.revision ?? 0, "rewrite"); return;
      }
      else if (out.error.kind === "cancelled") this.drainTailHint();
      else {
        this.tailFailed = true;
        if (this.jumping) { this.jumping = false; this.viewportPlanner.submit("tail-unavailable"); }
        this.fail(out.error);
        this.version.value++;
      }
      return;
    }
    this.tailFailed = false;
    const relation = revisionRelation(out.value.revision, this.revision);
    // The first successful tail read establishes the cursor; only established cursors need verification.
    if (relation === "newer") { void this.refreshSelection(out.value.revision); return; }
    if (relation === "older") {
      // Verify stale evidence once; only a real queued hint may demand another tail read.
      void this.verify();
      return;
    }
    if (known && !latest && this.following.peek() && !this.isLoaded(Math.max(0, out.value.total - WINDOW_NODES))) {
      void this.readTail(true);
      return;
    }
    this.revision = out.value.revision;
    this.setTotal(out.value.total);
    const last = out.value.items.at(-1);
    const atTail = out.value.total === 0 || (last && ordinalOf(last) === out.value.total - 1);
    if (!this.install(out.value, capability, viewport ? () => {
      if (this.restoringViewport !== viewport) return;
      forgetReadingPlace(this.cache, this.scope);
      this.restoringViewport = undefined;
      if (this.lastAnchor) this.scrollRequest = this.viewTop = this.scrollFor(this.lastAnchor);
    } : undefined, atTail ? adopted : undefined)) {
      this.tailFailed = true;
      this.jumping = false;
      return;
    }
    if (capability !== this.acceptedView.currentCapability || epoch !== this.epoch || this.disposed) return;

    if (!saved && !viewport && (out.value.total === 0 || last && ordinalOf(last) === out.value.total - 1)) {
      const manifest = this.cache.store(this.scope, "history.tail", { total: out.value.total, revision: out.value.revision }, 0);
      manifest.release();
    }

    if (this.following.peek()) {
      this.lastAnchor = undefined;
      this.jumping = false;
      this.scrollRequest = Number.MAX_SAFE_INTEGER;
      this.bump(capability, false, () => {
        if (!this.tailAgain && (this.total === 0 || (last && ordinalOf(last) === this.total - 1)) &&
            (this.total === 0 || this.acceptedView.peek().range?.last === this.total - 1)) this.newer.value = false;
      });
    }
    if (this.following.peek() && last && (ordinalOf(last) ?? -1) < this.total - 1) {
      void this.readTail(true);
      return;
    }
    this.drainTailHint();
    this.pump();
  }

  /** Consume one coalesced hint after the active owner read releases its slot. */
  private drainTailHint(): void {
    if (!this.tailAgain || this.disposed || this.ownerPaused || this.tailCancel || this.verifying) return;
    this.tailAgain = false;
    if (this.ownerNeedsCut) { void this.refreshSelection(0, "rewrite"); return; }
    if (this.restoringViewport) {
      if (this.restoringViewport.recovery) void this.refreshSelection(this.revision ?? 0, "rewrite");
      else void this.readTail();
    } else if (this.following.peek()) {
      if (this.historyImages?.() && this.revision !== undefined) void this.refreshSelection(this.revision, "follow");
      else void this.readTail();
    } else {
      this.newer.value = true;
      if (this.ownerPlacement?.()) void this.refreshSelection(this.revision ?? 0, "rewrite");
    }
  }

  private fail(message: string | OpError): void {
    if (this.total === 0) this.status.value = "error";
    this.error.value = message;
  }

  // ---- storing ----

  private setTotal(total: number): void {
    if (total === this.total) return;
    this.total = total;
    for (const b of [...this.buckets.keys()]) {
      if (b * WINDOW_NODES >= total) { this.dropBucket(b); continue; }
      const held = this.buckets.bucket(b);
      const limit = total - b * WINDOW_NODES;
      if (held && limit < WINDOW_NODES && held.items.slice(limit).some(Boolean)) {
        const trimmed = new Bucket();
        trimmed.items = held.items.map((item, slot) => slot < limit ? item : undefined);
        trimmed.filled = trimmed.items.filter(Boolean).length;
        this.storeBucket(b, trimmed);
      }
    }
    for (const i of this.heights.h.keys()) if (i >= total) this.heights.clear(i);
    this.reconcileBodyPositions();
  }

  private reconcileBodyPositions(): void {
    this.bodies.reconcile(({ nodeId, ordinal }) => ordinal !== undefined && this.itemAt(ordinal)?.node_id === nodeId ? ordinal : undefined);
  }

  private cachedSelection(viewport?: SavedViewport): { window: HistoryWindowResult } | undefined {
    const manifest = viewport ?? this.cache.find<SavedTail>(this.scope, "history.tail")?.peek();
    if (!manifest) return;
    const { total, revision } = manifest;
    const items: HistoryItem[] = [];
    let held: Bucket | undefined;
    for (let ordinal = viewport?.range.first ?? Math.max(0, total - WINDOW_NODES); ordinal <= (viewport?.range.last ?? total - 1); ordinal++) {
      const b = Math.floor(ordinal / WINDOW_NODES), slot = ordinal % WINDOW_NODES;
      if (!held || slot === 0) held = this.cache.find<Bucket>(this.scope, this.bucketKey(b, revision))?.peek();
      const row = held?.items[slot];
      if (!row) return;
      items.push(row);
    }
    return { window: { thread_id: this.scope, total, revision, items } };
  }

  private bucketKey(index: number, revision = this.revision): string {
    return JSON.stringify(["history.bucket", revision, index]);
  }

  private storeBucket(index: number, bucket: Bucket): void {
    const held = this.cache.store(this.scope, this.bucketKey(index), bucket, WINDOW_NODES * 384 + bucket.items.reduce((sum, row) => sum + givenAnswerBytes(row), 0));
    this.attachBucket(index, held.ref, held.release);
  }

  private attachBucket(index: number, ref: ReadRef<Bucket>, unpin = ref.pin()): void {
    const owner = this.buckets;
    const prior = owner.get(index);
    const entry: BorrowedBucket = { ref, unpin, unlisten: ref.onEvict(() => {
      if (this.buckets !== owner || owner.get(index) !== entry || this.disposed) return;
      this.applyHeights(() => { this.dropBucket(index); return true; }, false);
      if (!this.installingPage) {
        this.reconcileBodyPositions();
        this.bump();
      }
    }) };
    owner.set(index, entry);
    if (prior) this.releaseBucket(prior);
  }

  private releaseBucket(bucket: BorrowedBucket): void {
    bucket.unlisten();
    bucket.unpin?.();
  }

  private updateBucketPins(): void {
    const first = this.following.peek() ? Math.max(0, this.total - 1) : (this.lastAnchor?.ordinal ?? this.locate(this.viewTop));
    const last = this.following.peek() ? first : Math.max(first, this.locate(this.viewTop + this.viewHeight));
    const from = Math.max(0, Math.floor(first / WINDOW_NODES) - 1);
    const to = Math.floor(last / WINDOW_NODES) + 1;
    for (const [index, bucket] of this.buckets) {
      if (index >= from && index <= to && !bucket.unpin) bucket.unpin = bucket.ref.pin();
    }
    for (const [index, bucket] of this.buckets) {
      if (index >= from && index <= to) continue;
      const release = bucket.unpin;
      bucket.unpin = undefined;
      release?.();
    }
  }

  /** Eviction discards both content and its measurements. */
  private dropBucket(b: number): void {
    const bucket = this.buckets.get(b);
    if (bucket) this.releaseBucket(bucket);
    this.buckets.delete(b);
    this.wanted.delete(b);
    this.failed.delete(b);
    this.inflight.get(b)?.cancel.cancel();
    this.inflight.delete(b);
    for (let i = b * WINDOW_NODES; i < (b + 1) * WINDOW_NODES; i++) this.heights.clear(i);
  }

  private install(result: HistoryWindowResult, capability = this.acceptedView.currentCapability, afterCommit?: () => void, adopted?: AdoptedBeforeRead): boolean {
    if (capability !== this.acceptedView.currentCapability || this.disposed) return false;
    const prior = this.acceptedView.peek();
    if (!admitsBucketPlacement(this.epoch, prior, result.placement)) return false;
    this.installBucketPage(stageBucketPage(this.bucketPageState(), result.items),
      () => this.bump(capability, true, afterCommit, adopted, result));
    return true;
  }

  private bucketPageState() {
    const buckets = this.buckets;
    return { total: this.total, tailKnown: this.tailKnown, bucketAt: (index: number) => buckets.bucket(index) };
  }

  private installBucketPage(next: ReturnType<typeof stageBucketPage>, publish: () => void): void {
    batch(() => {
      // Lease release can synchronously evict a bucket. Publish only after all lease changes.
      this.installingPage = true;
      try {
        this.applyHeights(() => {
          for (const [index, bucket] of next.buckets) this.storeBucket(index, bucket);
          this.tailKnown = next.tailKnown;
          this.updateBucketPins();
          return true;
        }, false);
      } finally {
        this.installingPage = false;
      }
      this.reconcileBodyPositions();
      this.status.value = "ready";
      this.error.value = undefined;
      publish();
    });
  }

  /** Runs a height change with the anchor row held in place. */
  private applyHeights(change: () => boolean, publish = true): void {
    const follow = this.following.peek();
    const a = this.total > 0 ? (this.lastAnchor ?? this.anchor(this.viewTop)) : undefined;
    const before = a ? this.offsetOf(a.ordinal) : 0;
    const changed = change();
    if (a && !follow) {
      const top = correctedScrollTop(this.viewTop, before, this.offsetOf(a.ordinal));
      if (Math.abs(top - this.viewTop) > 0.5) {
        this.scrollRequest = top;
        this.viewTop = top;
      }
    }
    if (changed && publish) this.version.value++;
  }
}
