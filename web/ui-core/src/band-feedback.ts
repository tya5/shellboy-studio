import { signal, type ReadonlySignal } from "@preact/signals-core";
import type { ThreadActionScope } from "../../data/src/thread-action-scope";

/** One action's hold on the band's feedback slot. `settle` publishes its error (none for a success); `withdraw` ends it. */
export type FeedbackClaim = {
  readonly settle: (error: string | undefined) => void;
  readonly withdraw: () => void;
};

/**
 * The bottom band's one error slot (Studio 552, 635). Every action that reports there claims it when it starts; only the
 * latest claim may publish or withdraw, so a late result of an older claim is dropped. The error stays until the next
 * claim, a dismissal or the owner scope's end; a success publishes nothing, because the changed row or list shows it.
 */
export class BandFeedback {
  private current?: object;
  private readonly error = signal<string>();
  readonly feedback: ReadonlySignal<string | undefined> = this.error;

  constructor(private readonly scope: ThreadActionScope) {}

  claim(): FeedbackClaim {
    const attempt = {};
    this.scope.admit(() => {
      this.current = attempt;
      this.error.value = undefined;
    });
    const own = (error: string | undefined) => this.scope.admit(() => {
      if (this.current === attempt) this.error.value = error;
    });
    return { settle: own, withdraw: () => own(undefined) };
  }

  dismiss(): void {
    this.scope.admit(() => { this.error.value = undefined; });
  }
}
