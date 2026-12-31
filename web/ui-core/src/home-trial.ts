import { computed, effect, signal } from "@preact/signals-core";
import type { TrialSlot } from "./shortcut-selection";
import type { ConversationBinding } from "./conversation-binding";
import type { HomeCandidate, HomeClient, HomeOffer, HomeRefusal } from "./home-choice";

interface Attempt {
  binding: ConversationBinding;
  key: string;
  directory: string;
  instance: string;
  restore(): void;
}
export interface HomeTrialEntry extends Attempt { kind: "home"; candidate: HomeCandidate }
interface Host { binding?: ConversationBinding; directory?: string; instance?: string; connected: boolean }

export class HomeTrial {
  readonly shown = computed(() => { const entry = this.slot.value; return entry?.kind === "home" ? entry : undefined; });
  readonly feedback = signal<{ attempt: Attempt; state: "reading" | HomeRefusal }>();
  private request?: AbortController;
  private readonly observe: () => void;

  constructor(private readonly client: HomeClient, private readonly host: () => Host, private readonly slot: TrialSlot = signal(),
    private readonly cancelKeysOffer: () => void = () => {}) {
    this.observe = effect(() => {
      const host = this.host();
      const current = this.shown.peek();
      const feedback = this.feedback.peek();
      if (current && !this.belongs(current, host)) this.leave();
      if (feedback && !this.belongs(feedback.attempt, host)) this.cancel();
      else if (feedback?.state === "reading" && !host.connected) {
        this.cancel();
        this.feedback.value = { attempt: feedback.attempt, state: "unavailable" };
      }
    });
  }

  private belongs(attempt: Attempt, host: Host) {
    return host.binding === attempt.binding && host.directory === attempt.directory &&
      (host.instance === undefined || host.instance === attempt.instance);
  }

  async try(binding: ConversationBinding, key: string, offer: HomeOffer, restore: () => void) {
    const host = this.host();
    if (!host.connected || host.binding !== binding || !host.instance || !host.directory) return;
    if (this.feedback.peek()?.attempt.key === key && this.request) return;
    this.cancelKeysOffer();
    this.cancel();
    const attempt = { binding, key, directory: host.directory, instance: host.instance, restore };
    const request = this.request = new AbortController();
    this.feedback.value = { attempt, state: "reading" };
    const result = await this.client.tryOffer(offer, request.signal);
    if (this.request !== request) return;
    this.request = undefined;
    const next = this.host();
    if (!this.belongs(attempt, next) || !next.connected) { this.feedback.value = undefined; return; }
    if (result.kind === "refused") { this.feedback.value = { attempt, state: result.reason }; return; }
    this.feedback.value = undefined;
    this.slot.value = { kind: "home", ...attempt, candidate: result.value };
  }

  returnToHistory() {
    const current = this.shown.peek();
    this.leave();
    current?.restore();
  }

  leave() { if (this.shown.peek()) this.slot.value = undefined; this.cancel(); }

  dispatched(thread: string) {
    if (this.feedback.peek()?.attempt.binding.threadId === thread) this.cancel();
    if (this.shown.peek()?.binding.threadId === thread) this.leave();
  }

  cancel() { this.request?.abort(); this.request = undefined; this.feedback.value = undefined; }
  close() { this.observe(); this.leave(); }
}
