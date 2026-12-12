export interface ScrollSample {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export type ScrollIntentState = Readonly<{
  following: boolean;
  top: number;
  programTop?: number | undefined;
  height?: number;
  viewport?: number;
  upward: boolean;
  touchY?: number;
}>;

export const initialScrollIntent: ScrollIntentState = { following: true, top: 0, upward: false };

export type ScrollGesture =
  | { kind: "touch-start" | "touch-move"; y: number }
  | { kind: "upward"; upward: boolean };

const end = (sample: ScrollSample) => Math.max(0, sample.scrollHeight - sample.clientHeight);

export function scrollGesture(state: ScrollIntentState, gesture: ScrollGesture): ScrollIntentState {
  switch (gesture.kind) {
    case "touch-start": return { ...state, touchY: gesture.y };
    case "touch-move": return { ...state, touchY: gesture.y,
      upward: state.upward || (state.touchY !== undefined && gesture.y > state.touchY) };
    case "upward": return { ...state, upward: gesture.upward };
  }
}

export function scrollTarget(sample: ScrollSample, top: number): number | undefined {
  const target = Math.min(Math.max(0, top), end(sample));
  return sample.scrollTop === target ? undefined : target;
}

export function recordProgramScroll(state: ScrollIntentState, sample: ScrollSample): ScrollIntentState {
  const { scrollTop: top, scrollHeight: height, clientHeight: viewport } = sample;
  return { ...state, top, programTop: top, height, viewport };
}

export function observeScroll(state: ScrollIntentState, sample: ScrollSample): { state: ScrollIntentState; moved: boolean } {
  const { scrollTop: top, scrollHeight: height, clientHeight: viewport } = sample;
  const resized = state.height !== height || state.viewport !== viewport;
  const limit = end(sample);
  let { following, upward } = state;
  let moved = false;
  // With no scroll range, neither a clamp nor its native event can move the reader.
  if (limit > 0 && (state.programTop === undefined || !(Math.abs(top - state.programTop) < 1))) {
    // A resize clamp and a queued scroll event observe the same bounded prior offset.
    const previous = Math.min(state.top, limit);
    const clamped = state.top > limit && Math.abs(top - limit) < 1;
    moved = !clamped && top !== previous && (!resized || upward);
    if (moved) {
      upward = false;
      if (top < previous) following = false;
      else if (!resized && limit - top <= 1) following = true;
    }
  }
  return { state: { ...state, top, height, viewport, programTop: undefined, following, upward }, moved };
}

/** Pixels cannot reattach across an unloaded edge or while a read is unresolved. */
export function mayFollowEdge(coverage: boolean, pendingRead: boolean, following: boolean): boolean {
  return pendingRead ? following : coverage;
}
