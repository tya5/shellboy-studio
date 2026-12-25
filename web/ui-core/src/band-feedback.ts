import { signal, type ReadonlySignal } from "@preact/signals-core";

export type FeedbackClaim = { readonly settle: (error: string | undefined) => void };

/** The page's one error line. A reporting action clears it at start; failures replace it in arrival order. */
export class BandFeedback {
  private directory = {};
  private readonly error = signal<string>();
  readonly feedback: ReadonlySignal<string | undefined> = this.error;

  claim(): FeedbackClaim {
    const directory = this.directory;
    this.dismiss();
    return { settle: error => {
      if (error !== undefined && this.directory === directory) this.error.value = error;
    } };
  }

  dismiss(): void { this.error.value = undefined; }

  /** Old-directory results cannot write into the new directory's page. */
  reset(): void {
    this.directory = {};
    this.dismiss();
  }
}
