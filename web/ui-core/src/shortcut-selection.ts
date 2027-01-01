import type { ConversationBinding } from "./conversation-binding";
import type { PendingOffer } from "./pending-offer";
import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import type { HomeOffer } from "./home-choice";
import type { HomeTrialEntry } from "./home-trial";
import type { KeysChoice, KeysClient, KeysRecord, KeysRow, KeysWrite } from "./kept-keys";

export type KeysTrial = { kind: "keys"; record: KeysRecord; rows: KeysRow[]; restore(): void; id: symbol };
export type TrialSlot = Signal<HomeTrialEntry | KeysTrial | undefined>;
const defaults: KeysRow[] = [];
const sameRecord = (a: KeysRecord, b: KeysRecord) => a.slug === b.slug && a.digest === b.digest
  && a.source === b.source && a.label === b.label && a.thread_id === b.thread_id;

class DirectorySelection {
  readonly saved = signal<KeysChoice>();
  readonly feedback = signal<{ owner: "read" | "reset" | symbol; state: "failed" | "unconfirmed" | "stale"; lost?: { record: KeysRecord; epoch: number } }>();
  readonly busy = signal(false);
  order = 0;
}

export class ShortcutSelection {
  private readonly directoryState = computed(() => { this.ownerKey.value; return new DirectorySelection(); });
  readonly saved = computed(() => this.directoryState.value.saved.value);
  readonly busy = computed(() => this.directoryState.value.busy.value);
  readonly feedback = computed(() => this.directoryState.value.feedback.value);
  readonly trialFeedback = computed(() => this.feedback.value?.owner === this.trial.value?.id ? this.feedback.value?.state : undefined);
  readonly off = signal(false);
  readonly trial = computed(() => { const entry = this.slot.value; return entry?.kind === "keys" ? entry : undefined; });
  readonly active = computed(() => {
    if (this.trial.value) return this.trial.value.rows;
    if (this.off.value) return defaults;
    const saved = this.saved.value;
    return saved?.kind === "kept" ? saved.rows : saved ? defaults : undefined;
  });
  private disposed = false;
  private resetOrder = 0;
  readonly resetPressed = signal(0);

  constructor(private readonly client: KeysClient, readonly slot: TrialSlot,
    readonly directory: ReadonlySignal<string | undefined>, private readonly connected: () => boolean, private readonly pending: PendingOffer,
    private readonly ownerKey: ReadonlySignal<string | undefined>) {}

  async read(recover?: "read" | "reset" | symbol) {
    const held = this.directoryState.peek(), directory = this.directory.peek();
    if (!directory || !this.connected() || held.busy.peek()) return;
    const order = ++held.order;
    const answer = await this.client.read(directory);
    if (!this.current(held) || held.order !== order) return;
    batch(() => {
      const feedback = held.feedback.peek();
      const selected = recover !== undefined && feedback?.owner === recover;
      if (answer.kind === "refused") {
        if (!feedback) held.feedback.value = { owner: "read", state: "failed" };
        return;
      }
      held.saved.value = answer;
      if (feedback?.owner === "reset" ? answer.kind === "standard" : selected || feedback?.owner === "read") held.feedback.value = undefined;
      if (selected && feedback?.lost && typeof recover === "symbol" && answer.kind === "kept" && sameRecord(answer.record, feedback.lost.record))
        this.promote(recover, feedback.lost.epoch);
    });
  }

  try(binding: ConversationBinding, key: string, offer: HomeOffer, restore: () => void) {
    return this.pending.try<Extract<Awaited<ReturnType<KeysClient["proposal"]>>, { kind: "proposal" }>>(binding, key, restore, async signal => {
      const answer = await this.client.proposal(offer.slug, offer.digest, signal);
      return answer.kind === "proposal" ? { value: answer } : { reason: answer.kind === "refused" ? answer.reason : "invalid_format" };
    }, (attempt, answer) => {
      this.slot.value = { kind: "keys", id: Symbol(), record: { ...answer.record, label: offer.label, thread_id: attempt.binding.threadId }, rows: answer.rows, restore };
    });
  }

  directoryChanged() { if (this.trial.peek()) this.slot.value = undefined; }
  close() { this.disposed = true; }
  back() { this.pending.cancel(); const trial = this.trial.peek(); if (trial) { this.slot.value = undefined; trial.restore(); } }
  async keep() { const trial = this.trial.peek(); if (trial) await this.write("keep", trial); }
  async reset() {
    this.pending.cancel();
    batch(() => { this.resetPressed.value = ++this.resetOrder; this.off.value = true; this.slot.value = undefined; });
    await this.write("reset");
  }

  private current(held: DirectorySelection) { return !this.disposed && this.directoryState.peek() === held; }
  private promote(id: symbol, reset: number) {
    if (reset === this.resetOrder) this.off.value = false;
    if (this.trial.peek()?.id === id) this.slot.value = undefined;
  }
  private async write(kind: KeysWrite["kind"], trial?: KeysTrial) {
    const held = this.directoryState.peek(), directory = this.directory.peek();
    const revision = held.saved.peek()?.revision;
    const owner = trial?.id ?? "reset";
    if (!directory || !this.connected() || !revision || held.busy.peek()) { held.feedback.value = { owner, state: "failed" }; return; }
    const epoch = this.resetOrder;
    ++held.order;
    held.busy.value = true;
    held.feedback.value = undefined;
    const answer = await this.client.write(directory, trial ? { kind: "keep", revision, record: trial.record } : { kind: "reset", revision });
    if (!this.current(held)) return;
    batch(() => {
      held.busy.value = false;
      if (answer.kind === "saved") { held.saved.value = answer.choice; if (trial) this.promote(trial.id, epoch); return; }
      const stale = answer.kind === "refused" && "current" in answer;
      if (stale) held.saved.value = answer.current;
      if (epoch !== this.resetOrder || stale && !trial && answer.current.kind === "standard") return;
      const lost = answer.kind === "unconfirmed" && trial ? { record: trial.record, epoch } : undefined;
      held.feedback.value = { owner, state: stale ? "stale" : lost ? "unconfirmed" : "failed", lost };
    });
  }
}
