import { computed, signal } from "@preact/signals-core";
import { initialScrollIntent, observeScroll, recordProgramScroll, scrollGesture, type ScrollSample } from "./scroll-intent";
import { ViewportGeometry } from "./viewport-geometry";

/** An immutable, already accepted cut. The caller owns publication and slot order. */
export type ViewportCut = {
  readonly scope: object;
  readonly measurementContext: object;
  readonly keys: readonly string[];
  readonly estimate: number;
};

export type ViewportAnchor = {
  readonly key: string;
  /** Signed position relative to the visible start, not an absolute scroll offset. */
  readonly viewportOffset: number;
  readonly insideRow?: number;
};

export type ViewportUpdate = {
  readonly measurements?: readonly (readonly [key: string, height: number])[];
  /** Coordinates are in the slot space. The adapter qualifies and normalizes them. */
  readonly observation?: { readonly kind: "native" | "program"; readonly sample: ScrollSample };
  readonly intent?: { readonly kind: "jump" | "detach" | "upward" | "other" };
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
  readonly anchor: "none" | "preserved" | "lost" | "unresolved";
  readonly visibleMeasuredKeys: readonly string[];
};

const emptySample: ScrollSample = { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };

type Frame = {
  cut: ViewportCut;
  geometry: ViewportGeometry;
  following: boolean;
  sample: ScrollSample | undefined;
  observed: boolean;
  anchor: NonNullable<ViewportUpdate["anchor"]> | null;
};

function plan(frame: Frame): ViewportPlan {
  const { cut, geometry, anchor } = frame;
  const sample = frame.sample ?? emptySample;
  const rowAnchor = typeof anchor === "object" ? anchor : null;
  const extent = geometry.offset(cut.keys.length);
  const end = Math.max(0, extent - sample.clientHeight);
  const following = frame.following;
  const index = rowAnchor ? geometry.indexOf(rowAnchor.key) : undefined;
  const target = following ? end : index !== undefined && rowAnchor
    ? geometry.offset(index) + (rowAnchor.insideRow ?? 0) - rowAnchor.viewportOffset
    : sample.scrollTop;
  const offset = Math.max(0, Math.min(end, target));
  const range = geometry.range(offset, sample.clientHeight, following);
  return {
    cut, range, extent, offset, following,
    before: geometry.offset(range[0]), after: extent - geometry.offset(range[1]),
    scrollTo: !frame.sample || offset === sample.scrollTop ? undefined : offset,
    anchor: anchor === "removed" ? "lost" : !anchor ? "none" : index === undefined ? "unresolved" : "preserved",
    visibleMeasuredKeys: frame.observed
      ? geometry.visibleIndices(sample.scrollTop, sample.clientHeight).map(i => cut.keys[i]!)
      : [],
  };
}

/** One live binding; no subscriber sees an intermediate cut, range or correction. */
export class ViewportPlanner {
  private intent = initialScrollIntent;
  private readonly frame = signal<Frame | undefined>(undefined);
  readonly result = computed(() => {
    const frame = this.frame.value;
    return frame && plan(frame);
  });

  /** Called only by the accepted-view owner, never by a delayed DOM callback. */
  accept(cut: ViewportCut, update: ViewportUpdate = {}): void {
    this.publish(cut, update);
  }

  /** Measurements and intent observations are valid only for the exact current cut. */
  update(cut: ViewportCut, update: ViewportUpdate): void {
    if (this.frame.peek()?.cut === cut) this.publish(cut, update);
  }

  release(): void {
    this.intent = initialScrollIntent;
    this.frame.value = undefined;
  }

  private publish(cut: ViewportCut, update: ViewportUpdate): void {
    const prior = this.frame.peek();
    const sameScope = prior?.cut.scope === cut.scope;
    const sameCut = prior?.cut === cut;
    let intent = sameScope ? this.intent : initialScrollIntent;
    const geometry = sameCut ? prior.geometry : new ViewportGeometry(cut.keys, cut.estimate,
      sameScope && prior.cut.measurementContext === cut.measurementContext ? prior.geometry : undefined);
    let sample = sameScope ? prior.sample : undefined;
    let observed = sameCut && prior.observed;
    let anchor = sameScope ? prior.anchor : null;
    if (!sameCut && typeof anchor === "object" && anchor?.insideRow !== undefined) anchor = "unresolved";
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
        sample = { ...next };
      }
      observed = true;
      if (update.observation.kind === "program") intent = recordProgramScroll(intent, sample);
      else {
        const outcome = observeScroll(intent, sample);
        intent = outcome.state;
        if (outcome.moved) anchor = null;
      }
    }
    if (update.intent?.kind === "jump" || update.intent?.kind === "detach") {
      intent = { ...intent, following: update.intent.kind === "jump" };
      anchor = null;
    }
    if (update.anchor !== undefined) anchor = update.anchor;
    this.intent = intent;
    if (!sameCut || intent.following !== prior.following || measured || sample !== prior.sample || observed !== prior.observed || !sameAnchor(anchor, prior.anchor)) {
      this.frame.value = { cut, geometry, following: intent.following, sample, observed, anchor };
    }
  }
}

function sameAnchor(a: Frame["anchor"], b: Frame["anchor"]): boolean {
  return a === b || (a !== null && typeof a === "object" && b !== null && typeof b === "object"
    && a.key === b.key && a.viewportOffset === b.viewportOffset && a.insideRow === b.insideRow);
}
