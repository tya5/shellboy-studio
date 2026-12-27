import { computed, signal, type ReadonlySignal } from "@preact/signals-core";

export type FeedbackClaim = { readonly settle: (error: string | undefined) => void };

/** The page's one error line. A reporting action clears it at start; failures replace it in arrival order. */
export class BandFeedback {
  private directory = {};
  private readonly error = signal<{ text: string; key?: string }>();
  readonly feedback: ReadonlySignal<string | undefined> = computed(() => this.error.value?.text);

  claim(): FeedbackClaim {
    const directory = this.directory;
    this.dismiss();
    return { settle: text => this.settle(directory, text) };
  }

  /** A panel action does not clear unrelated words when pressed, even if it later settles in the band. */
  claimPanel(action: string, target: string): FeedbackClaim & { isCurrent(): boolean } {
    const directory = this.directory;
    const key = JSON.stringify([action, target]);
    const isCurrent = () => this.directory === directory;
    return { isCurrent, settle: text => this.settle(directory, text, key) };
  }

  private settle(directory: object, text: string | undefined, key?: string): void {
    if (this.directory !== directory || text === "") return;
    if (text !== undefined) this.error.value = key === undefined ? { text } : { text, key };
    else if (key !== undefined && this.error.peek()?.key === key) this.dismiss();
  }

  dismiss(): void { this.error.value = undefined; }

  /** Old-directory results cannot write into the new directory's page. */
  reset(): void {
    this.directory = {};
    this.dismiss();
  }
}
