import { computed, effect, signal } from "@preact/signals-core";
import type { TrialSlot } from "./shortcut-selection";
import type { ConversationBinding } from "./conversation-binding";
import type { HomeCandidate, HomeClient, HomeOffer } from "./home-choice";
import { belongs, PendingOffer, type OfferAttempt, type OfferHost } from "./pending-offer";

export interface HomeTrialEntry extends OfferAttempt { kind: "home"; candidate: HomeCandidate }

export class HomeTrial {
  readonly shown = computed(() => { const entry = this.slot.value; return entry?.kind === "home" ? entry : undefined; });
  private readonly observe: () => void;

  constructor(private readonly client: HomeClient, host: () => OfferHost, private readonly slot: TrialSlot = signal(),
    private readonly pending = new PendingOffer(host)) {
    this.observe = effect(() => {
      const next = host(), current = this.shown.peek();
      if (current && !belongs(current, next)) this.leave();
    });
  }

  try(binding: ConversationBinding, key: string, offer: HomeOffer, restore: () => void) {
    return this.pending.try(binding, key, restore, signal => this.client.tryOffer(offer, signal),
      (attempt, candidate) => { this.slot.value = { kind: "home", ...attempt, candidate }; });
  }

  returnToHistory() {
    const current = this.shown.peek();
    this.leave();
    this.pending.cancel();
    current?.restore();
  }

  leave() { if (this.shown.peek()) this.slot.value = undefined; }

  dispatched(thread: string) {
    if (this.pending.feedback.peek()?.attempt.binding.threadId === thread) this.pending.cancel();
    if (this.shown.peek()?.binding.threadId === thread) this.leave();
  }

  close() { this.observe(); this.pending.close(); this.leave(); }
}
