import { signal } from "@preact/signals-core";

export interface ScrollSample {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

type IntentState = {
  following: boolean;
  top: number;
  programTop?: number | undefined;
  height?: number | undefined;
  viewport?: number | undefined;
  upward: boolean;
  touchY?: number | undefined;
};

const end = (sample: ScrollSample) => Math.max(0, sample.scrollHeight - sample.clientHeight);

/** Numeric scroll intent, independent of how a design measures or writes the scroller. */
export class ScrollIntent {
  private readonly state = signal<IntentState>({ following: true, top: 0, upward: false });

  get following(): boolean { return this.state.peek().following; }
  set following(following: boolean) {
    const state = this.state.peek();
    if (state.following !== following) this.state.value = { ...state, following };
  }

  programTarget(sample: ScrollSample, top: number): number | undefined {
    const target = Math.min(Math.max(0, top), end(sample));
    return sample.scrollTop === target ? undefined : target;
  }

  recordProgram(sample: ScrollSample): void {
    const state = this.state.peek();
    const { scrollTop: top, scrollHeight: height, clientHeight: viewport } = sample;
    if (state.top === top && state.programTop === top && state.height === height && state.viewport === viewport) return;
    this.state.value = { ...state, top, programTop: top, height, viewport };
  }

  touchStart(y: number): void {
    const state = this.state.peek();
    if (state.touchY !== y) this.state.value = { ...state, touchY: y };
  }
  touchMove(y: number): void {
    const state = this.state.peek();
    if (state.touchY !== y) this.state.value = { ...state, touchY: y, upward: state.upward || (state.touchY !== undefined && y > state.touchY) };
  }
  key(key: string): void { this.setUpward(["PageUp", "Home", "ArrowUp"].includes(key)); }
  wheel(deltaY: number): void { this.setUpward(deltaY < 0); }

  private setUpward(upward: boolean): void {
    const state = this.state.peek();
    if (state.upward !== upward) this.state.value = { ...state, upward };
  }

  observe(sample: ScrollSample): { following: boolean; moved: boolean } {
    const state = this.state.peek();
    const { scrollTop: top, scrollHeight: height, clientHeight: viewport } = sample;
    const resized = state.height !== height || state.viewport !== viewport;
    const limit = end(sample);
    let { following, upward } = state;
    let moved = false;
    if (limit === 0) {
      moved = state.programTop === undefined && top !== state.top;
      following = true;
    } else if (state.programTop === undefined || !(Math.abs(top - state.programTop) < 1)) {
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
    if (resized || top !== state.top || state.programTop !== undefined || following !== state.following || upward !== state.upward) {
      this.state.value = { ...state, top, height, viewport, programTop: undefined, following, upward };
    }
    return { following, moved };
  }
}
