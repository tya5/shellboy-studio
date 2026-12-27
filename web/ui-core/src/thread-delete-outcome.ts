import type { FeedbackClaim } from "./band-feedback";
import { batch, computed, signal, type ReadonlySignal } from "@preact/signals-core";

/** Threads a delete was sent for whose end Core did not confirm. Its identity is the token an answer is taken for. */
export type UnconfirmedDelete = { readonly ids: readonly string[] };

/**
 * The Thread list's one action failure (#653, #685) and the one unconfirmed delete (#666): one pair per page, so
 * a Core restart in the same data directory keeps both; another data directory drops them without a word.
 * A newer failure replaces the words; acceptance clears only the same action and target.
 */
export class ThreadDeleteOutcome {
  private directory = {};
  private readonly words = signal<{ text: string; key?: string }>();
  readonly failure: ReadonlySignal<string | undefined> = computed(() => this.words.value?.text);
  private readonly record = signal<{ held: UnconfirmedDelete; words: object | undefined }>();
  readonly unconfirmed: ReadonlySignal<UnconfirmedDelete | undefined> = computed(() => this.record.value?.held);

  /** `deleted`: the one path by which Threads Core deleted leave this page's state. */
  constructor(readonly deleted: (ids: readonly string[]) => void) {}

  /** At a delete's send: the shown failure goes; the returned report writes a failure only into this data directory. */
  claim(): (message: string) => void {
    const directory = this.directory;
    if (this.words.peek()?.key === undefined) this.dismiss();
    return message => { if (message && this.directory === directory) this.words.value = { text: message }; };
  }

  claimAction(action: string, targets: readonly string[]): FeedbackClaim {
    const directory = this.directory;
    const key = JSON.stringify([action, [...targets].sort()]);
    return { settle: text => {
      if (this.directory !== directory) return;
      if (text) this.words.value = { text, key };
      else if (text === undefined && this.words.peek()?.key === key) this.dismiss();
    } };
  }

  dismiss(): void { this.words.value = undefined; }

  /**
   * Holds the IDs of an unconfirmed delete with any still held. `message` is its report's words: if the list shows them,
   * they belong to this record and go when Core answers that the delete happened.
   */
  hold(ids: readonly string[], message: string): void {
    const shown = this.words.peek();
    const held = this.record.peek()?.held.ids ?? [];
    this.record.value = { held: { ids: [...new Set([...held, ...ids])] }, words: shown?.text === message ? shown : undefined };
  }

  covers(ids: readonly string[]): boolean {
    return this.record.value?.held.ids.some(id => ids.includes(id)) ?? false;
  }

  /**
   * Core's answer for `held`, taken only while that record still stands. `gone`: IDs Core answered not found;
   * `settled`: every other ID was answered as present. A settled answer ends the record; when every ID is gone the
   * delete succeeded, so its words go too. Otherwise the record keeps what is not proved gone and is asked again.
   */
  answer(held: UnconfirmedDelete, gone: readonly string[], settled: boolean): void {
    const current = this.record.peek();
    if (current?.held !== held) return;
    batch(() => {
      const rest = held.ids.filter(id => !gone.includes(id));
      if (settled) {
        this.record.value = undefined;
        if (!rest.length && current.words && this.words.peek() === current.words) this.words.value = undefined;
      } else if (gone.length) this.record.value = { held: { ids: rest }, words: current.words };
    });
  }

  /** Another data directory: nothing of the old one stays. */
  reset(): void {
    this.directory = {};
    batch(() => {
      this.words.value = undefined;
      this.record.value = undefined;
    });
  }
}
