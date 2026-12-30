import { effect, signal } from "@preact/signals-core";
import type { ConversationBinding } from "./conversation-binding";
import type { HomeCandidate, HomeClient, HomeOffer, HomeRefusal } from "./home-choice";

export interface TrialAddress {
  push(marker: string): void;
  back(marker: string): boolean;
}
interface Attempt {
  binding: ConversationBinding;
  key: string;
  directory: string;
  instance: string;
  restore(): void;
}
interface Trial extends Attempt { candidate: HomeCandidate; marker: string }
interface Host { binding?: ConversationBinding; directory?: string; instance?: string; connected: boolean }

export class HomeTrial {
  readonly shown = signal<Trial>();
  readonly feedback = signal<{ attempt: Attempt; state: "reading" | HomeRefusal }>();
  private request?: AbortController;
  private returning?: string;
  private restoreOnReturn = true;
  private readonly observe: () => void;

  constructor(private readonly client: HomeClient, private readonly address: TrialAddress, private readonly host: () => Host) {
    this.observe = effect(() => {
      const host = this.host();
      const current = this.shown.peek();
      const feedback = this.feedback.peek();
      if (current && !this.belongs(current, host)) this.shown.value = undefined;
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

  async try(binding: ConversationBinding, key: string, offer: HomeOffer, current: () => boolean, restore: () => void) {
    const host = this.host();
    if (!host.connected || host.binding !== binding || !host.instance || !host.directory || !current()) return;
    if (this.feedback.peek()?.attempt.key === key && this.request) return;
    this.cancel();
    const attempt = { binding, key, directory: host.directory, instance: host.instance, restore };
    const request = this.request = new AbortController();
    this.feedback.value = { attempt, state: "reading" };
    const result = await this.client.tryOffer(offer, request.signal);
    if (this.request !== request) return;
    this.request = undefined;
    const next = this.host();
    if (!this.belongs(attempt, next) || !next.connected || !current()) { this.feedback.value = undefined; return; }
    if (result.kind === "refused") { this.feedback.value = { attempt, state: result.reason }; return; }
    this.feedback.value = undefined;
    const previous = this.shown.peek();
    const marker = previous?.marker ?? globalThis.crypto.randomUUID();
    if (!previous) this.address.push(marker);
    this.shown.value = { ...attempt, marker, candidate: result.value };
  }

  returnToHistory(restore = true) {
    const current = this.shown.peek();
    if (!current || this.returning === current.marker) return;
    this.returning = current.marker;
    this.restoreOnReturn = restore;
    if (!this.address.back(current.marker)) this.location(undefined);
  }

  location(marker: string | undefined, restore = true) {
    const current = this.shown.peek();
    if (current && current.marker !== marker) {
      this.shown.value = undefined;
      if (restore && (this.returning !== current.marker || this.restoreOnReturn)) current.restore();
      this.returning = undefined;
    }
    if (!current || current.marker !== marker) this.cancel();
  }

  dispatched(thread: string) {
    if (this.feedback.peek()?.attempt.binding.threadId === thread) this.cancel();
    if (this.shown.peek()?.binding.threadId === thread) this.returnToHistory(false);
  }

  private cancel() { this.request?.abort(); this.request = undefined; this.feedback.value = undefined; }
  close() { this.observe(); this.cancel(); this.shown.value = undefined; }
}
