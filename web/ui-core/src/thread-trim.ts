import { ThreadExportReview } from "./thread-export-review";
import type { ThreadExporter } from "../../data/src/thread-export";
import { batch, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type Operations, type OwnerInfo, type ThreadTrimPreview } from "../../data/src";
import { ownerInfo, type OwnerSource } from "./owner-connection";

/** The counts the Trim sheet shows, from Core's preview: each is exact (Studio 640). */
export function trimCounts(preview: ThreadTrimPreview) {
  const exact = (count: number) => ({ count, exact: true }) as const;
  return { originals: exact(preview.sourceIds.length), summaries: exact(preview.summaries), spills: exact(preview.spills), kept: exact(preview.protectedSources),
    sharedSummaries: exact(preview.sharedSummaries), sharedSpills: exact(preview.sharedSpills) };
}

export type TrimReviewState =
  | { kind: "idle" | "reading" | "stale" }
  /** The confirmed preview stays shown while it runs: a sheet does not shrink because its main button was pressed (Studio 640). */
  | { kind: "confirming"; sent: boolean; preview: ThreadTrimPreview }
  | { kind: "ready"; preview: ThreadTrimPreview }
  | { kind: "failed"; error: OpError }
  | { kind: "queued"; jobId: string };

export type TrimAskSettlement =
  | { kind: "answered"; text: string; partial: boolean }
  | { kind: "closed" }
  | { kind: "failed"; error: OpError };

export type TrimExtractionState =
  | { kind: "sending"; sent: boolean }
  | { kind: "awaiting"; id: string }
  | TrimAskSettlement;

export type TrimExportView = { available: boolean; kind?: NonNullable<ThreadExportReview["kind"]> };
export type TrimConfirmation = { kind: "hidden" | "confirming" }
  | { kind: "ready" | "exportPending"; preview: ThreadTrimPreview };

type OwnerScope = { selected: boolean; epoch?: string };

/** Owns one review for one selected Thread and one connected owner. */
export class ThreadTrimReview {
  private readonly state = signal<TrimReviewState>({ kind: "idle" });
  readonly view: { readonly value: TrimReviewState } = this.state;
  private read?: Cancel;
  private readonly extraction = signal<TrimExtractionState>();
  readonly askView: { readonly value: TrimExtractionState | undefined } = this.extraction;
  private stopAsk?: () => void;
  private retired = false;
  private generation = 0;
  private readonly exportState = new ThreadExportReview();
  private readonly ownerScope = signal<OwnerScope>();
  private stopOwner?: () => void;

  constructor(private readonly ops: Pick<Operations, "previewThreadTrim" | "confirmThreadTrim" | "askThread">, private readonly instance: string,
              private readonly context: import("../../data/src").ThreadContext, private readonly isSelected: () => boolean,
              private readonly observeAsk: (id: string, settle: (outcome: TrimAskSettlement) => void) => () => void,
              private readonly exporter?: ThreadExporter["exportThread"]) {}

  private current(): boolean {
    return !this.retired && this.ownerScope.value?.selected !== false && this.isSelected();
  }

  observeOwner(data: OwnerSource): void {
    this.stopOwner?.();
    this.stopOwner = effect(() => {
      const info = ownerInfo(data);
      untracked(() => this.ownerChanged(info));
    });
  }

  private ownerChanged(info: OwnerInfo | undefined): void {
    const selected = info?.instance_id === this.instance;
    const epoch = selected ? info?.operation_epoch ?? undefined : undefined;
    const prior = this.ownerScope.peek();
    if (prior?.selected === selected && prior.epoch === epoch) return;
    batch(() => {
      this.ownerScope.value = { selected, epoch };
      if (prior) {
        this.exportState.retire();
        const state = this.state.peek();
        if (state.kind === "confirming" && (!selected || !state.sent)) this.state.value = { kind: "stale" };
        this.invalidate();
      }
    });
  }

  get exportView(): TrimExportView {
    return { available: !!this.ownerScope.value?.epoch, kind: this.exportState.kind };
  }

  get confirmation(): TrimConfirmation {
    const state = this.state.value;
    if (!this.current()) return { kind: "hidden" };
    if (state.kind === "confirming") return { kind: "confirming" };
    if (state.kind !== "ready" || !state.preview.sourceIds.length) return { kind: "hidden" };
    return { kind: this.exportState.kind === "pending" ? "exportPending" : "ready", preview: state.preview };
  }

  async export(): Promise<void> {
    const epoch = this.ownerScope.peek()?.epoch;
    if (!this.exporter || !epoch || this.state.peek().kind !== "ready") return;
    await this.exportState.start(this.exporter, { instance: this.instance, epoch, thread: this.context }, () => this.current());
  }

  invalidate(): void {
    this.generation++;
    this.read?.cancel();
    this.read = undefined;
    const kind = this.state.peek().kind;
    if (kind === "reading" || kind === "ready") this.state.value = { kind: "stale" };
  }

  retire(): void {
    this.retired = true;
    this.stopOwner?.();
    this.exportState.retire();
    this.stopAsk?.();
    this.invalidate();
  }

  async preview(): Promise<void> {
    const kind = this.state.peek().kind;
    const ask = this.extraction.peek();
    if (!this.current() || kind === "reading" || kind === "confirming" || ask?.kind === "sending" || ask?.kind === "awaiting") return;
    const read = this.read = new Cancel();
    this.state.value = { kind: "reading" };
    const result = await this.ops.previewThreadTrim(this.context, this.instance, read);
    if (this.read !== read) return;
    this.read = undefined;
    if (!this.current()) return;
    this.state.value = result.ok ? { kind: "ready", preview: result.value } : { kind: "failed", error: result.error };
  }

  async extract(accepted: ThreadTrimPreview, source: GuideSource, sourceIsCurrent: () => boolean): Promise<void> {
    const review = this.state.peek();
    const prior = this.extraction.peek();
    if (!this.current() || !sourceIsCurrent() || review.kind !== "ready" || review.preview !== accepted
      || !accepted.sourceIds.length || prior?.kind === "sending" || prior?.kind === "awaiting") return;
    this.invalidate();
    const generation = this.generation;
    let sending: TrimExtractionState = { kind: "sending", sent: false };
    this.extraction.value = sending;
    const text = `Before any history trim, extract durable project knowledge from these exact original node IDs: ${JSON.stringify(accepted.sourceIds)}. Write notes only in the selected Docs source ${JSON.stringify({ name: source.name, path: source.path })}. Reply with what you wrote and any source nodes you could not read. Do not trim history.`;
    const result = await this.ops.askThread(this.context.threadId, text, {
      selectedInstance: this.instance,
      canSend: () => this.current() && this.generation === generation && sourceIsCurrent() && this.extraction.peek() === sending,
      onSent: () => { if (this.extraction.peek() === sending) this.extraction.value = sending = { kind: "sending", sent: true }; },
    });
    if (!this.current() || this.extraction.peek() !== sending) return;
    if (!result.ok) { this.extraction.value = { kind: "failed", error: result.error }; return; }
    const awaiting: TrimExtractionState = { kind: "awaiting", id: result.value.message_id };
    this.extraction.value = awaiting;
    this.stopAsk?.();
    this.stopAsk = this.observeAsk(awaiting.id, outcome => {
      if (this.current() && this.extraction.peek() === awaiting) this.extraction.value = outcome;
    });
  }

  /**
   * `closed` receives a failure that arrives after the sheet closed with the Trim already sent: closing hid it but
   * did not stop it, so its owner outside the sheet shows it (Studio 635). An unsent Trim is never sent after close.
   */
  async confirm(accepted: ThreadTrimPreview, closed: (error: OpError) => void): Promise<void> {
    const decision = this.confirmation;
    if (decision.kind !== "ready" || decision.preview !== accepted) return;
    let committing: Extract<TrimReviewState, { kind: "confirming" }> = { kind: "confirming", sent: false, preview: accepted };
    const generation = this.generation;
    this.state.value = committing;
    const result = await this.ops.confirmThreadTrim(accepted, {
      selectedInstance: this.instance,
      canSend: () => this.current() && this.generation === generation && this.state.peek() === committing,
      onSent: () => { if (this.state.peek() === committing) this.state.value = committing = { kind: "confirming", sent: true, preview: accepted }; },
    });
    if (this.state.peek() !== committing) return;
    if (this.retired) {
      if (committing.sent && !result.ok) closed(result.error);
      return;
    }
    if (!this.current()) return;
    this.state.value = result.ok ? { kind: "queued", jobId: result.value.gcJobId }
      : { kind: "failed", error: result.error };
  }
}
