import { effect, signal } from "@preact/signals-core";
import type { ConversationBinding } from "./conversation-binding";
import type { ChoiceRefusal } from "./studio-choice";

export type OfferHost = { binding?: ConversationBinding; directory?: string; instance?: string; connected: boolean };
export type OfferAttempt = { binding: ConversationBinding; directory: string; instance: string; key: string; restore(): void };
export const belongs = (attempt: OfferAttempt, host: OfferHost) => host.binding === attempt.binding && host.directory === attempt.directory
  && (host.instance === undefined || host.instance === attempt.instance);

export class PendingOffer {
  readonly feedback = signal<{ attempt: OfferAttempt; state: "reading" | ChoiceRefusal }>();
  private request?: AbortController;
  private readonly observe: () => void;

  constructor(readonly host: () => OfferHost) {
    this.observe = effect(() => {
      const current = host(), feedback = this.feedback.peek();
      if (feedback && !belongs(feedback.attempt, current)) this.cancel();
      else if (feedback?.state === "reading" && !current.connected) {
        this.cancel();
        this.feedback.value = { attempt: feedback.attempt, state: "unavailable" };
      }
    });
  }

  async try<T>(binding: ConversationBinding, key: string, restore: () => void,
    read: (signal: AbortSignal) => Promise<{ value: T; reason?: never } | { reason: ChoiceRefusal; value?: never }>, admit: (attempt: OfferAttempt, value: T) => void) {
    const host = this.host();
    if (!host.connected || host.binding !== binding || !host.directory || !host.instance || this.request && this.feedback.peek()?.attempt.key === key) return;
    this.cancel();
    const attempt = { binding, key, directory: host.directory, instance: host.instance, restore };
    const request = this.request = new AbortController();
    this.feedback.value = { attempt, state: "reading" };
    const result = await read(request.signal), next = this.host();
    if (this.request !== request) return;
    this.request = undefined;
    if (!next.connected || next.instance !== attempt.instance || !belongs(attempt, next)) { this.feedback.value = undefined; return; }
    this.feedback.value = result.reason !== undefined ? { attempt, state: result.reason } : undefined;
    if (result.reason === undefined) admit(attempt, result.value);
  }

  /** A message went to that Thread: the answer being tried is no longer its last one. */
  dispatched(thread: string) { if (this.feedback.peek()?.attempt.binding.threadId === thread) this.cancel(); }

  cancel() { this.request?.abort(); this.request = undefined; this.feedback.value = undefined; }
  close() { this.observe(); this.cancel(); }
}
