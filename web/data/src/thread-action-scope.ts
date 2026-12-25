import { computed, signal, type ReadonlySignal } from "@preact/signals-core";

let nextScopeKey = 0;

/** One accepted owner's Thread intents. Retirement dismisses receipts, not sent writes. */
export class ThreadActionScope {
  readonly key = ++nextScopeKey;
  private readonly setDelete = signal<object | undefined>(undefined);
  /**
   * True while a set delete sent from any sheet of this owner is out (WorkSheet README: a newer sheet's action is
   * unavailable until it ends). Closing a sheet or a selection does not end it; only that delete's settlement does.
   */
  readonly setDeleteOut: ReadonlySignal<boolean> = computed(() => this.setDelete.value !== undefined);

  constructor(private active = true) {}

  retire(): void { this.active = false; }

  /** Marks a set delete as out; its returned end clears only that delete. Undefined while another one is out. */
  sendSetDelete(): (() => void) | undefined {
    if (this.setDelete.peek()) return;
    const sent = {};
    this.setDelete.value = sent;
    return () => { if (this.setDelete.peek() === sent) this.setDelete.value = undefined; };
  }

  admit<T>(work: () => T): T | undefined {
    if (this.active) return work();
  }

  async submit<T>(work: () => Promise<T>, receive: (value: T) => void): Promise<void> {
    if (!this.active) return;
    const result = await work();
    this.admit(() => receive(result));
  }
}
