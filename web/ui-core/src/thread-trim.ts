import type { exportThread, ThreadExportOutcome } from "../../data/src/thread-export";
import { batch, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type Operations, type OwnerView, type ThreadTrimPreview } from "../../data/src";

export type TrimReviewState =
  | { kind: "idle" | "reading" | "stale" }
  | { kind: "confirming"; sent: boolean }
  | { kind: "ready"; preview: ThreadTrimPreview }
  | { kind: "failed"; error: OpError }
  | { kind: "queued"; jobId: string };

export type TrimAskSettlement =
  | { kind: "answered"; text: string; partial: boolean }
  | { kind: "closed" }
  | { kind: "failed"; error: OpError };

export type TrimExtractionState =
  | { kind: "sending" }
  | { kind: "awaiting"; id: string }
  | TrimAskSettlement;

type Export = { kind: "pending"; abort: AbortController } | { kind: ThreadExportOutcome };
export type TrimExportView = { available: boolean; kind?: Export["kind"] };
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
  private readonly exportState = signal<Export>();
  private readonly ownerScope = signal<OwnerScope>();
  private stopOwner?: () => void;

  constructor(private readonly ops: Pick<Operations, "previewThreadTrim" | "confirmThreadTrim" | "askThread">, private readonly instance: string,
              readonly threadId: string, private readonly isSelected: () => boolean,
              private readonly observeAsk: (id: string, settle: (outcome: TrimAskSettlement) => void) => () => void,
              private readonly exporter?: typeof exportThread) {}

  private current(): boolean {
    return !this.retired && this.ownerScope.value?.selected !== false && this.isSelected();
  }

  observeOwner(owner: Pick<ReadonlySignal<OwnerView>, "subscribe">): void {
    this.stopOwner?.();
    this.stopOwner = owner.subscribe(publication => {
      const selected = publication.state === "connected" && publication.info.instance_id === this.instance;
      const epoch = selected ? publication.info.operation_epoch ?? undefined : undefined;
      const prior = this.ownerScope.peek();
      if (prior?.selected === selected && prior.epoch === epoch) return;
      batch(() => {
        this.ownerScope.value = { selected, epoch };
        if (prior) {
          this.retireExport();
          const state = this.state.peek();
          if (state.kind === "confirming" && (!selected || !state.sent)) this.state.value = { kind: "stale" };
          this.invalidate();
        }
      });
    });
  }

  get exportView(): TrimExportView {
    return { available: !!this.ownerScope.value?.epoch, kind: this.exportState.value?.kind };
  }

  get confirmation(): TrimConfirmation {
    const state = this.state.value;
    if (!this.current()) return { kind: "hidden" };
    if (state.kind === "confirming") return { kind: "confirming" };
    if (state.kind !== "ready" || !state.preview.sourceIds.length) return { kind: "hidden" };
    return { kind: this.exportState.value?.kind === "pending" ? "exportPending" : "ready", preview: state.preview };
  }

  private retireExport(): void {
    const prior = this.exportState.peek();
    this.exportState.value = undefined;
    if (prior?.kind === "pending") prior.abort.abort();
  }

  async export(): Promise<void> {
    const epoch = this.ownerScope.peek()?.epoch;
    if (!this.exporter || !epoch || !this.current() || this.state.peek().kind !== "ready"
      || this.exportState.peek()?.kind === "pending") return;
    const attempt: Export = { kind: "pending", abort: new AbortController() };
    this.exportState.value = attempt;
    const kind = await this.exporter({ instance: this.instance, epoch, thread_id: this.threadId }, attempt.abort.signal)
      .catch(() => "failed" as const);
    if (this.current() && this.exportState.peek() === attempt) this.exportState.value = { kind };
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
    this.retireExport();
    this.stopAsk?.();
    this.invalidate();
  }

  async preview(): Promise<void> {
    const kind = this.state.peek().kind;
    const ask = this.extraction.peek();
    if (!this.current() || kind === "reading" || kind === "confirming" || ask?.kind === "sending" || ask?.kind === "awaiting") return;
    const read = this.read = new Cancel();
    this.state.value = { kind: "reading" };
    const result = await this.ops.previewThreadTrim(this.threadId, this.instance, read);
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
    const sending: TrimExtractionState = { kind: "sending" };
    this.extraction.value = sending;
    const text = `Before any history trim, extract durable project knowledge from these exact original node IDs: ${JSON.stringify(accepted.sourceIds)}. Write notes only in the selected Docs source ${JSON.stringify({ name: source.name, path: source.path })}. Reply with what you wrote and any source nodes you could not read. Do not trim history.`;
    const result = await this.ops.askThread(this.threadId, text, {
      selectedInstance: this.instance,
      canSend: () => this.current() && this.generation === generation && sourceIsCurrent() && this.extraction.peek() === sending,
      onSent() {},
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

  async confirm(accepted: ThreadTrimPreview): Promise<void> {
    const decision = this.confirmation;
    if (decision.kind !== "ready" || decision.preview !== accepted) return;
    const committing: TrimReviewState = { kind: "confirming", sent: false };
    const generation = this.generation;
    this.state.value = committing;
    const result = await this.ops.confirmThreadTrim(accepted, {
      selectedInstance: this.instance,
      canSend: () => this.current() && this.generation === generation && this.state.peek() === committing,
      onSent: () => { if (this.state.peek() === committing) committing.sent = true; },
    });
    if (!this.current() || this.state.peek() !== committing) return;
    this.state.value = result.ok ? { kind: "queued", jobId: result.value.gcJobId }
      : { kind: "failed", error: result.error };
  }
}
