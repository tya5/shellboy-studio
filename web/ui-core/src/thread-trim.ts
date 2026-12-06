import { signal } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type Operations, type ThreadTrimPreview } from "../../data/src";

type Review =
  | { kind: "idle" | "reading" | "stale" | "confirming" }
  | { kind: "ready"; preview: ThreadTrimPreview }
  | { kind: "failed"; error: OpError }
  | { kind: "queued"; jobId: string };

type Extraction =
  | { kind: "sending" }
  | { kind: "awaiting"; id: string }
  | { kind: "answered"; text: string; partial: boolean }
  | { kind: "closed" }
  | { kind: "failed"; error: OpError };

/** Owns one review for one selected Thread and one connected owner. */
export class ThreadTrimReview {
  private readonly state = signal<Review>({ kind: "idle" });
  readonly view: { readonly value: Review } = this.state;
  private read?: Cancel;
  private readonly extraction = signal<Extraction>();
  readonly askView: { readonly value: Extraction | undefined } = this.extraction;
  private askRead?: Cancel;
  private askDirty = false;
  private retired = false;
  private generation = 0;

  constructor(private readonly ops: Operations, private readonly instance: string,
              readonly threadId: string, private readonly isSelected: () => boolean) {}

  private current(): boolean { return !this.retired && this.isSelected(); }

  invalidate(): void {
    this.generation++;
    this.read?.cancel();
    this.read = undefined;
    const kind = this.state.peek().kind;
    if (kind === "reading" || kind === "ready") this.state.value = { kind: "stale" };
  }

  retire(): void {
    this.retired = true;
    this.askRead?.cancel();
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
    const sending: Extraction = { kind: "sending" };
    this.extraction.value = sending;
    const text = `Before any history trim, extract durable project knowledge from these exact original node IDs: ${JSON.stringify(accepted.sourceIds)}. Write notes only in the selected Docs source ${JSON.stringify({ name: source.name, path: source.path })}. Reply with what you wrote and any source nodes you could not read. Do not trim history.`;
    const result = await this.ops.askThread(this.threadId, text, {
      selectedInstance: this.instance,
      canSend: () => this.current() && this.generation === generation && sourceIsCurrent() && this.extraction.peek() === sending,
      onSent() {},
    });
    if (!this.current() || this.extraction.peek() !== sending) return;
    if (!result.ok) { this.extraction.value = { kind: "failed", error: result.error }; return; }
    this.extraction.value = { kind: "awaiting", id: result.value.message_id };
    this.askChanged();
  }

  askChanged(): void {
    const ask = this.extraction.peek();
    if (!this.current() || ask?.kind !== "awaiting") return;
    if (this.askRead) { this.askDirty = true; return; }
    void this.readAsk(ask);
  }

  private async readAsk(ask: Extract<Extraction, { kind: "awaiting" }>): Promise<void> {
    const cancel = this.askRead = new Cancel();
    try {
      const receipt = await this.ops.messageReceipt(ask.id, { selectedInstance: this.instance, cancel });
      if (!this.current() || this.extraction.peek() !== ask || !receipt.ok || receipt.value.thread_id !== this.threadId) return;
      const reply = receipt.value.receivedAsk;
      if (reply?.reply_state === "ignored" || reply?.reply_state === "cancelled") this.extraction.value = { kind: "closed" };
      if (reply?.reply_state !== "replied") return;
      const body = await this.ops.askReplyBody(reply.reply_node_id, this.instance, cancel);
      if (!this.current() || this.extraction.peek() !== ask || !body.ok) return;
      this.extraction.value = { kind: "answered", text: body.value.text, partial: !!body.value.next_cursor };
    } finally {
      this.askRead = undefined;
      if (this.askDirty) { this.askDirty = false; this.askChanged(); }
    }
  }

  async confirm(accepted: ThreadTrimPreview): Promise<void> {
    const review = this.state.peek();
    if (!this.current() || review.kind !== "ready" || review.preview !== accepted || !accepted.sourceIds.length) return;
    const committing: Review = { kind: "confirming" };
    const generation = this.generation;
    this.state.value = committing;
    const result = await this.ops.confirmThreadTrim(accepted, {
      selectedInstance: this.instance,
      canSend: () => this.current() && this.generation === generation && this.state.peek() === committing,
      onSent() {},
    });
    if (!this.current() || this.state.peek() !== committing) return;
    this.state.value = result.ok ? { kind: "queued", jobId: result.value.gcJobId }
      : { kind: "failed", error: result.error };
  }
}
