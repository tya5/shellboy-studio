import { signal, type ReadonlySignal } from "@preact/signals-core";
import type { OpError, Outcome } from "./errors";
import { acceptOutputsWindow, applyOutputsDelta, type OutputsCut, type OutputsDelta, type OutputsWindow } from "./outputs-cut";
import { Cancel } from "./operations";

type Event = { seq: number; change: OutputsDelta };
type State = { cut?: OutputsCut; loading: boolean; error?: OpError };
type Read = (cancel: Cancel) => Promise<Outcome<OutputsWindow>>;
const MAX_PENDING_EVENTS = 64;

function cutSequence(cursor: string, instance: string): number | undefined {
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(
      atob(cursor.replace(/-/g, "+").replace(/_/g, "/")), byte => byte.charCodeAt(0),
    )));
    if (value.v === 1 && value.instance_id === instance && Number.isSafeInteger(value.seq) && value.seq >= 0) return value.seq;
  } catch { /* Never accept an unfenced window. */ }
}

/** One owner and Thread. The watch must already cover the window read. */
export class OutputsObservation {
  private readonly publication = signal<State>({ loading: false });
  readonly state: ReadonlySignal<State> = this.publication;
  private request?: Cancel;
  private acceptedSeq = -1;
  private pending: Event[] = [];
  private lostAt = -1;

  constructor(private readonly instance: string, private readonly read: Read) {}

  receive(event: Event): void {
    if (event.seq <= this.acceptedSeq) return;
    if (this.request) {
      if (event.change.kind === "lost" || this.pending.length === MAX_PENDING_EVENTS) {
        this.lostAt = Math.max(this.lostAt, event.seq);
        this.pending = [];
      } else this.pending.push(event);
      return;
    }
    const cut = this.publication.peek().cut;
    if (event.change.kind === "lost" || !cut) {
      this.lostAt = Math.max(this.lostAt, event.seq);
      this.refresh();
    } else {
      this.acceptedSeq = event.seq;
      this.publication.value = { cut: applyOutputsDelta(cut, event.change), loading: false };
    }
  }

  /** Initial read, scope loss, or reattachment after loss. Keep the prior display. */
  refresh(): void {
    if (this.request) return;
    const cancel = new Cancel();
    this.request = cancel;
    this.publication.value = { cut: this.publication.peek().cut, loading: true };
    void this.settle(cancel);
  }

  suspend(): void {
    const cancel = this.request;
    this.request = undefined;
    this.pending = [];
    cancel?.cancel();
    this.publication.value = { cut: this.publication.peek().cut, loading: false };
  }

  private async settle(cancel: Cancel): Promise<void> {
    const result = await this.read(cancel);
    if (this.request !== cancel) return;
    this.request = undefined;
    const prior = this.publication.peek().cut;
    if (!result.ok) {
      this.pending = [];
      this.publication.value = { cut: prior, loading: false, error: result.error };
      return;
    }
    const seq = cutSequence(result.value.changeCursor, this.instance);
    if (seq === undefined || seq < this.acceptedSeq) {
      this.pending = [];
      this.publication.value = { cut: prior, loading: false, error: { kind: "invalid_response", message: "Invalid Outputs change cursor" } };
      return;
    }
    if (this.lostAt > seq) {
      this.refresh();
      return;
    }
    let cut = acceptOutputsWindow(result.value, prior);
    this.acceptedSeq = seq;
    for (const { seq, change } of this.pending) {
      if (seq <= this.acceptedSeq || change.kind !== "complete") continue;
      cut = applyOutputsDelta(cut, change);
      this.acceptedSeq = seq;
    }
    this.pending = [];
    this.lostAt = -1;
    this.publication.value = { cut, loading: false };
  }
}
