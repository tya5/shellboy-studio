import { signal } from "@preact/signals-core";
import type { ThreadExporter, ThreadExportOutcome } from "../../data/src/thread-export";

type Attempt = { kind: "pending"; abort: AbortController } | { kind: ThreadExportOutcome };

/** Owns the browser export receipt for one admitted owner, epoch and Thread. */
export class ThreadExportReview {
  private readonly state = signal<Attempt>();
  get kind() { return this.state.value?.kind; }

  retire(): void {
    const prior = this.state.peek();
    this.state.value = undefined;
    if (prior?.kind === "pending") prior.abort.abort();
  }

  async start(exporter: ThreadExporter["exportThread"], target: Parameters<ThreadExporter["exportThread"]>[0], current: () => boolean, onAccepted?: (kind: ThreadExportOutcome) => void): Promise<void> {
    if (!current() || this.state.peek()?.kind === "pending") return;
    const attempt: Attempt = { kind: "pending", abort: new AbortController() };
    this.state.value = attempt;
    const kind = await exporter(target, attempt.abort.signal).catch(() => "failed" as const);
    if (current() && this.state.peek() === attempt) { this.state.value = { kind }; onAccepted?.(kind); }
  }
}
