import { batch, computed, signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import type { HomeOffer } from "./home-choice";
import type { HomeTrialEntry } from "./home-trial";
import type { KeysChoice, KeysClient, KeysRecord, KeysRow, KeysWrite } from "./kept-keys";

export type KeysTrial = { kind: "keys"; record: KeysRecord; rows: KeysRow[]; restore(): void };
export type TrialSlot = Signal<HomeTrialEntry | KeysTrial | undefined>;
const defaults: KeysRow[] = [];
const sameRecord = (a: KeysRecord, b: KeysRecord) => a.slug === b.slug && a.digest === b.digest
  && a.source === b.source && a.label === b.label && a.thread_id === b.thread_id;

class DirectorySelection {
  readonly saved = signal<KeysChoice>();
  readonly feedback = signal<"read" | "keep" | "reset" | "unconfirmed" | "stale">();
  readonly busy = signal(false);
  lost?: { trial: KeysTrial; reset: number };
  order = 0;
}

export class ShortcutSelection {
  private readonly directoryState = computed(() => { this.directory.value; return new DirectorySelection(); });
  readonly saved = computed(() => this.directoryState.value.saved.value);
  readonly busy = computed(() => this.directoryState.value.busy.value);
  readonly feedback = computed(() => this.directoryState.value.feedback.value);
  readonly off = signal(false);
  readonly offer = signal<{ key: string; reading: boolean }>();
  readonly trial = computed(() => { const entry = this.slot.value; return entry?.kind === "keys" ? entry : undefined; });
  readonly active = computed(() => {
    if (this.trial.value) return this.trial.value.rows;
    if (this.off.value) return defaults;
    const saved = this.saved.value;
    return saved?.kind === "kept" ? saved.rows : saved ? defaults : undefined;
  });
  private request?: AbortController;
  private disposed = false;
  private resetOrder = 0;
  readonly resetPressed = signal(0);

  constructor(private readonly client: KeysClient, readonly slot: TrialSlot,
    readonly directory: ReadonlySignal<string | undefined>, private readonly connected: () => boolean, private readonly cancelHomeOffer: () => void) {}

  async read(recover = false) {
    const held = this.directoryState.peek(), directory = this.directory.peek();
    if (!directory || !this.connected() || held.busy.peek()) return;
    const order = ++held.order;
    const answer = await this.client.read(directory);
    if (!this.current(held) || held.order !== order) return;
    batch(() => {
      if (answer.kind === "refused") { held.feedback.value = "read"; return; }
      held.saved.value = answer;
      if (recover || held.feedback.peek() === "read") held.feedback.value = undefined;
      if (recover && held.lost && answer.kind === "kept" && sameRecord(answer.record, held.lost.trial.record)) this.promote(held.lost.trial, held.lost.reset);
      if (recover) held.lost = undefined;
    });
  }

  async try(key: string, offer: HomeOffer, thread_id: string, restore: () => void) {
    const held = this.directoryState.peek();
    if (!this.connected()) return;
    this.cancelHomeOffer();
    this.cancelOffer();
    const request = this.request = new AbortController();
    this.offer.value = { key, reading: true };
    const answer = await this.client.proposal(offer.slug, offer.digest, request.signal);
    if (this.request !== request || !this.current(held)) return;
    this.request = undefined;
    if (answer.kind !== "proposal" || !this.connected()) { this.offer.value = { key, reading: false }; return; }
    this.offer.value = undefined;
    this.slot.value = { kind: "keys", record: { ...answer.record, label: offer.label, thread_id }, rows: answer.rows, restore };
  }

  cancelOffer() { this.request?.abort(); this.request = undefined; this.offer.value = undefined; }
  directoryChanged() { this.cancelOffer(); if (this.trial.peek()) this.slot.value = undefined; }
  close() { this.disposed = true; this.cancelOffer(); }
  back() { this.cancelOffer(); const trial = this.trial.peek(); if (trial) { this.slot.value = undefined; trial.restore(); } }
  async keep() { const trial = this.trial.peek(); if (trial) await this.write("keep", trial); }
  async reset() {
    this.cancelOffer();
    this.cancelHomeOffer();
    batch(() => { this.resetPressed.value = ++this.resetOrder; this.off.value = true; this.slot.value = undefined; });
    await this.write("reset");
  }

  private current(held: DirectorySelection) { return !this.disposed && this.directoryState.peek() === held; }
  private promote(trial: KeysTrial, reset: number) {
    if (reset === this.resetOrder) this.off.value = false;
    if (this.trial.peek() === trial) this.slot.value = undefined;
  }
  private async write(kind: KeysWrite["kind"], trial?: KeysTrial) {
    const held = this.directoryState.peek(), directory = this.directory.peek();
    const revision = held.saved.peek()?.revision;
    if (!directory || !this.connected() || !revision || held.busy.peek()) { held.feedback.value = kind; return; }
    const reset = this.resetOrder;
    ++held.order;
    held.busy.value = true;
    held.feedback.value = undefined;
    held.lost = undefined;
    const answer = await this.client.write(directory, trial ? { kind: "keep", revision, record: trial.record } : { kind: "reset", revision });
    if (!this.current(held)) return;
    batch(() => {
      held.busy.value = false;
      if (answer.kind === "saved") { held.saved.value = answer.choice; if (trial) this.promote(trial, reset); return; }
      if (answer.kind === "refused" && "current" in answer) {
        held.saved.value = answer.current;
        if (kind === "reset" && answer.current.kind === "standard") return;
        if (reset === this.resetOrder) held.feedback.value = "stale";
        return;
      }
      if (answer.kind === "unconfirmed" && trial) held.lost = { trial, reset };
      if (reset !== this.resetOrder) return;
      held.feedback.value = answer.kind === "unconfirmed" && trial ? "unconfirmed" : kind;
    });
  }
}
