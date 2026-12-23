import { batch, computed, signal, type ReadonlySignal } from "@preact/signals-core";
import { initialScrollIntent, observeScroll, recordScrollPosition, scrollGesture, type ScrollSample } from "./scroll-intent";
import { ViewportGeometry } from "./viewport-geometry";

/** An immutable, already accepted cut. The caller owns publication and slot order. */
export type ViewportCut = {
  readonly scope: object;
  readonly measurementContext: object;
  readonly keys: readonly string[];
  readonly estimate: number;
  readonly windowed?: boolean;
};

export function coversSelectedTail(cut: { readonly pending: boolean; readonly revision?: number; readonly total: number; readonly range?: { readonly last: number } }): boolean {
  return !cut.pending && cut.revision !== undefined && (cut.total === 0 || cut.range?.last === cut.total - 1);
}

/** Merge exact positions into the existing saved order. Positions are not rows. */
export function orderTailEntries<T>(saved: readonly T[], additions: readonly { readonly entry: T; readonly ordinal: number }[], ordinalOf: (entry: T) => number | undefined): T[] {
  const entries = [...saved];
  const added = new Map(additions.map(slot => [slot.entry, slot.ordinal]));
  for (const { entry, ordinal } of additions) {
    const index = entries.findIndex(current => (added.get(current) ?? ordinalOf(current) ?? Infinity) > ordinal);
    entries.splice(index === -1 ? entries.length : index, 0, entry);
  }
  return entries;
}

type ReplyFact = NonNullable<import("../../data/src/protocol").HistoryWindowPlacement["live"]>;
export type PlannedReplyRow = Readonly<{ nodeId: string; ordinal: number; writing: boolean }>;

type CutRow = { readonly node_id?: string; readonly items?: readonly { readonly kind: string; readonly text_complete?: boolean }[] | null };

/** Whether the same-ID body hydration holds the complete saved text of a node. */
export type BodyHydrated = (nodeId: string) => boolean;

/**
 * A reply is committed once its node is in the accepted cut with the body its row will show;
 * nothing else settles it. A prose-only saved prefix (`text_complete: false`) counts only after
 * the same-ID body hydration holds the complete text. A row whose body is unavailable, for any
 * reason, never replaces painted text.
 */
export function replyCommitted(rows: readonly CutRow[], nodeId: string, hydrated: BodyHydrated): boolean {
  return rows.some(row => row.node_id === nodeId && !!row.items?.some(item => item.kind === "text")
    && (!bodyHydrates(row) || hydrated(nodeId)));
}

/** A prose-only saved prefix: its row shows the text the same-ID body hydration reads. */
export function bodyHydrates(row: CutRow): boolean {
  return !!row.items?.length && row.items.every(item => item.kind === "text") && row.items.some(item => item.text_complete === false);
}

/**
 * The single owner of reply slots in an owner-qualified cut, decided before any row is built.
 * The tail is append / replaceInPlace only: a Writing slot enters when Core places a reply whose
 * text has been published, and it leaves only when the same node is committed in the cut, whose
 * row then takes the same key. Newer placements, receipts and the reader's scroll position
 * neither remove nor hide it. `held` carries every uncommitted Writing slot into the next cut;
 * `rows` are those slots plus the unread placement shell this range covers.
 */
export function planReplyRows(cut: {
  readonly rows: readonly CutRow[];
  readonly range: Readonly<{ first: number; last: number }> | undefined;
  readonly revision: number | undefined;
}, facts: {
  readonly saved?: ReplyFact;
  readonly live?: ReplyFact;
  /** Reply ids whose published text is held for display. */
  readonly admitted: ReadonlySet<string>;
  /** The Writing slots this owner held after the previous accepted cut. */
  readonly held?: readonly PlannedReplyRow[];
  readonly previousNode?: string;
  readonly receiptNode?: string;
  readonly hydrated: BodyHydrated;
}): { rows: readonly PlannedReplyRow[]; held: readonly PlannedReplyRow[]; saved?: string; bodies: readonly string[] } {
  const { saved, live, admitted, held = [], previousNode, receiptNode, hydrated } = facts;
  const committed = (node: string) => replyCommitted(cut.rows, node, hydrated);
  // Core can reserve predecessors not yet in History. Admit only the reply,
  // not the positions between the saved tail and the reserved ordinal.
  const covered = (ordinal: number) => !!cut.range && ordinal >= cut.range.first && ordinal <= cut.range.last;
  const writing = new Map<string, number>();
  for (const row of held) writing.set(row.nodeId, row.ordinal);
  if (live?.reply_id && live.position.revision === cut.revision && (writing.has(live.reply_id) || admitted.has(live.reply_id))) {
    writing.set(live.reply_id, live.position.ordinal);
  }
  const result: PlannedReplyRow[] = [];
  // The unread placement shell: a saved reply inside this range whose node the cut has not read.
  if (saved?.reply_id && saved.position.revision === cut.revision && !writing.has(saved.reply_id)
    && !cut.rows.some(row => row.node_id === saved.reply_id) && covered(saved.position.ordinal)) {
    result.push({ nodeId: saved.reply_id, ordinal: saved.position.ordinal, writing: false });
  }
  // Writing membership does not depend on the range; the keyed viewport decides what to mount.
  const next: PlannedReplyRow[] = [];
  for (const [nodeId, ordinal] of writing) {
    if (committed(nodeId)) continue;
    const slot = { nodeId, ordinal, writing: true };
    next.push(slot);
    result.push(slot);
  }
  const promoted = [previousNode, live?.position.revision === cut.revision ? live?.reply_id : undefined].find(node => node !== undefined && committed(node));
  // A held slot whose saved prefix is in the cut waits for its body: that is the body read's demand.
  const bodies = next.flatMap(slot => cut.rows.some(row => row.node_id === slot.nodeId && bodyHydrates(row)) ? [slot.nodeId] : []);
  return { rows: result, held: next, saved: promoted ?? receiptNode, bodies };
}

export type ViewportAnchor = {
  readonly key: string;
  /** Signed position relative to the visible start, not an absolute scroll offset. */
  readonly viewportOffset: number;
  readonly insideRow?: number;
};

export type ViewportUpdate = {
  readonly measurements?: readonly (readonly [key: string, height: number])[];
  /** Coordinates are in the slot space. The adapter qualifies and normalizes them. */
  readonly observation?: { readonly kind: "native" | "measured"; readonly sample: ScrollSample; readonly origin?: number; readonly mayFollow?: boolean };
  readonly intent?: { readonly kind: "jump" | "detach" | "upward" | "other" };
  /** Candidate coordinates for this pass's one scroll write; the adapter resolves identities, policy picks one.
   * A correction is an argument of the pass and comes back as its target; it is never published state. */
  readonly correction?: Readonly<{ heading?: number | undefined; reading?: number | undefined; request?: number | undefined; origin?: number | undefined }>;
  /** Omitted preserves the row anchor; re-supply subrow coordinates on a new cut.
   * Null clears it. Removal requires owner proof. */
  readonly anchor?: ViewportAnchor | "removed" | "unresolved" | null;
};

export type ViewportPlan = {
  readonly cut: ViewportCut;
  readonly range: readonly [first: number, end: number];
  readonly before: number;
  readonly after: number;
  readonly extent: number;
  readonly offset: number;
  readonly scrollTo: number | undefined;
  readonly following: boolean;
  readonly anchor: "none" | "preserved" | "displaced" | "lost" | "unresolved";
  readonly offsets: readonly number[];
  readonly topIndex: number | undefined;
  readonly visibleMeasuredKeys: readonly string[];
};

const emptySample: ScrollSample = { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };

/** Published state only: a frame changes when its cut, geometry, sample, origin, observation or anchor does. */
type Frame = {
  cut: ViewportCut;
  geometry: ViewportGeometry;
  sample: ScrollSample | undefined;
  origin: number;
  observed: boolean;
  anchor: NonNullable<ViewportUpdate["anchor"]> | null;
};

/** What one accepted pass returns: whether the reader moved, and the target of its one scroll write. */
export type ViewportPass = { readonly moved: boolean; readonly target: ViewportCorrection | undefined };

/** The row anchor's slot-space position, unclamped; undefined without a resolvable row anchor. */
function anchorPosition({ geometry, anchor }: Frame): number | undefined {
  const rowAnchor = typeof anchor === "object" ? anchor : null;
  const index = rowAnchor ? geometry.indexOf(rowAnchor.key) : undefined;
  return index !== undefined && rowAnchor ? geometry.offset(index) + (rowAnchor.insideRow ?? 0) - rowAnchor.viewportOffset : undefined;
}

function scrollEnd(frame: Frame): number {
  return Math.max(0, frame.geometry.offset(frame.cut.keys.length) - (frame.sample ?? emptySample).clientHeight);
}

function plan(frame: Frame, following: boolean): ViewportPlan {
  const { cut, geometry, anchor } = frame;
  const sample = frame.sample ?? emptySample;
  const extent = geometry.offset(cut.keys.length);
  const end = scrollEnd(frame);
  const top = Math.max(0, sample.scrollTop - frame.origin);
  const anchorTarget = anchorPosition(frame);
  const target = following ? end : anchorTarget ?? top;
  const offset = Math.max(0, Math.min(end, target));
  const range = cut.windowed === false || sample.clientHeight <= 0 ? [0, cut.keys.length] as const
    : geometry.range(offset, sample.clientHeight, following);
  return {
    cut, range, extent, offset, following,
    before: geometry.offset(range[0]), after: extent - geometry.offset(range[1]),
    scrollTo: !frame.sample || offset === top ? undefined : offset,
    anchor: anchor === "removed" ? "lost" : !anchor ? "none"
      : !frame.sample || anchorTarget === undefined ? "unresolved"
      : !following && offset === anchorTarget ? "preserved" : "displaced",
    offsets: Array.from({ length: cut.keys.length + 1 }, (_, i) => geometry.offset(i)),
    topIndex: cut.keys.length ? geometry.locate(top) : undefined,
    visibleMeasuredKeys: frame.observed
      ? geometry.visibleIndices(top, sample.clientHeight).map(i => cut.keys[i]!)
      : [],
  };
}

/** One live binding; no subscriber sees an intermediate cut, range or correction. */
export class ViewportPlanner {
  private intent = initialScrollIntent;
  private readonly follow = signal(true);
  readonly followingState: ReadonlySignal<boolean> = computed(() => this.follow.value);
  get following(): boolean { return this.follow.peek(); }

  submit(intent: "jump" | "restore" | "tail-unavailable" | "detach" | "reattach"): void {
    this.follow.value = intent === "jump" || intent === "reattach";
  }

  /** Same intent policy even when accepted rows have not mounted. */
  observeUnbound(sample: ScrollSample, mayFollow: boolean): boolean {
    const outcome = observeScroll({ ...this.intent, following: this.following }, sample);
    this.intent = outcome.state;
    this.follow.value = mayFollow && outcome.state.following;
    return outcome.moved;
  }

  observePosition(sample: ScrollSample): void {
    this.intent = recordScrollPosition(this.intent, sample);
  }

  correctionTarget(correction: NonNullable<ViewportUpdate["correction"]>, readingPhase?: "reading-after-spacers") {
    return correctionTarget(correction, this.following, undefined, readingPhase);
  }

  gesture(gesture: import("./scroll-intent").ScrollGesture): void {
    this.intent = scrollGesture(this.intent, gesture);
  }
  private readonly frame = signal<Frame | undefined>(undefined);
  readonly result = computed(() => {
    const frame = this.frame.value;
    return frame && plan(frame, this.follow.value);
  });

  /** Render a newly accepted slot set before the layout effect can bind its DOM. */
  project(cut: ViewportCut, anchor?: ViewportAnchor): ViewportPlan {
    const current = this.result.value;
    return current?.cut === cut ? current : plan(this.nextFrame(cut, anchor), current && current.cut.scope !== cut.scope ? true : this.follow.value);
  }

  private nextFrame(cut: ViewportCut, supplied?: ViewportAnchor): Frame {
    const prior = this.frame.peek();
    const sameScope = prior?.cut.scope === cut.scope;
    const anchor = sameScope ? supplied ?? prior.anchor : null;
    return { cut, geometry: new ViewportGeometry(cut.keys, cut.estimate,
      sameScope && prior.cut.measurementContext === cut.measurementContext ? prior.geometry : undefined),
      sample: sameScope ? prior.sample : undefined, origin: sameScope ? prior.origin : 0,
      observed: false, anchor: typeof anchor === "object" && anchor?.insideRow !== undefined ? "unresolved" : anchor };
  }

  /** Called only by the accepted-view owner, never by a delayed DOM callback. */
  accept(cut: ViewportCut, update: ViewportUpdate = {}): ViewportPass {
    return this.publish(cut, update);
  }

  /** Measurements and intent observations are valid only for the exact current cut. */
  update(cut: ViewportCut, update: ViewportUpdate): boolean {
    return this.frame.peek()?.cut === cut && this.publish(cut, update).moved;
  }

  release(): void {
    this.intent = initialScrollIntent;
    this.frame.value = undefined;
  }

  /** A pass that changes nothing publishes nothing: the frame is replaced only when its state differs. */
  private publish(cut: ViewportCut, update: ViewportUpdate): ViewportPass {
    const prior = this.frame.peek();
    const sameScope = prior?.cut.scope === cut.scope;
    const sameCut = prior?.cut === cut;
    const replacedScope = prior !== undefined && !sameScope;
    const following = replacedScope ? true : this.follow.peek();
    let intent = { ...(replacedScope ? initialScrollIntent : this.intent), following };
    let moved = false;
    const { geometry, sample: previousSample, observed: wasObserved, anchor: previousAnchor } = sameCut ? prior : this.nextFrame(cut);
    let sample = previousSample, observed = wasObserved, anchor = previousAnchor;
    const origin = update.observation?.origin ?? (sameScope ? prior.origin : 0);
    let measured = false;
    for (const [key, height] of update.measurements ?? []) {
      if (geometry.measure(key, height)) measured = true;
    }
    // Read actual movement before choosing a correction; Jump/detach are explicit commands.
    if (update.intent?.kind === "upward" || update.intent?.kind === "other") {
      intent = scrollGesture(intent, { kind: "upward", upward: update.intent.kind === "upward" });
    }
    if (update.observation) {
      const next = update.observation.sample;
      if (!sample || sample.scrollTop !== next.scrollTop || sample.scrollHeight !== next.scrollHeight || sample.clientHeight !== next.clientHeight) {
        sample = { scrollTop: next.scrollTop, scrollHeight: next.scrollHeight, clientHeight: next.clientHeight };
      }
      observed = true;
      if (update.observation.kind !== "native") intent = recordScrollPosition(intent, sample);
      else {
        const outcome = observeScroll(intent, sample);
        intent = outcome.state;
        if (update.observation.mayFollow === false) intent = { ...intent, following: false };
        moved = outcome.moved;
        if (moved) anchor = null;
      }
    }
    if (update.intent?.kind === "jump" || update.intent?.kind === "detach") {
      intent = { ...intent, following: update.intent.kind === "jump" };
      anchor = null;
    }
    if (update.anchor !== undefined && (!moved || update.anchor === null)) anchor = update.anchor;
    this.intent = intent;
    const frame: Frame = !sameCut || measured || sample !== prior.sample || origin !== prior.origin || observed !== prior.observed || !sameAnchor(anchor, prior.anchor)
      ? { cut, geometry, sample, origin, observed, anchor } : prior;
    batch(() => {
      if (frame !== prior) this.frame.value = frame;
      this.follow.value = intent.following;
    });
    // The write target is resolved against the state this pass published, then returned, not stored.
    const keyed = anchorPosition(frame);
    const target = update.correction && correctionTarget(update.correction, intent.following,
      keyed === undefined ? undefined : Math.max(0, Math.min(scrollEnd(frame), keyed)) + frame.origin);
    return { moved, target };
  }
}

function sameAnchor(a: Frame["anchor"], b: Frame["anchor"]): boolean {
  return a === b || (a !== null && typeof a === "object" && b !== null && typeof b === "object"
    && a.key === b.key && a.viewportOffset === b.viewportOffset && a.insideRow === b.insideRow);
}

export type ViewportCorrection = {
  readonly target: number | "end";
  readonly source: "reveal" | "follow-tail" | "heading" | "reading-before-spacers" | "reading-after-spacers" | "keyed-anchor" | "request" | "row-origin";
};

function correctionTarget(correction: NonNullable<ViewportUpdate["correction"]>, following: boolean, keyed?: number,
  readingPhase: "reading-before-spacers" | "reading-after-spacers" = "reading-before-spacers"): ViewportCorrection | undefined {
  if (following) return { target: "end", source: "follow-tail" };
  if (correction.heading !== undefined) return { target: correction.heading, source: "heading" };
  if (correction.reading !== undefined) return { target: correction.reading, source: readingPhase };
  if (keyed !== undefined) return { target: keyed, source: "keyed-anchor" };
  if (correction.request !== undefined) return { target: correction.request, source: "request" };
  if (correction.origin !== undefined) return { target: correction.origin, source: "row-origin" };
}
