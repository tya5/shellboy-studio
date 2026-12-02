let nextScopeKey = 0;

/** One accepted owner's Thread intents. Retirement dismisses receipts, not sent writes. */
export class ThreadActionScope {
  readonly key = ++nextScopeKey;

  constructor(private active = true) {}

  retire(): void { this.active = false; }

  admit<T>(work: () => T): T | undefined {
    if (this.active) return work();
  }

  async submit<T>(work: () => Promise<T>, receive: (value: T) => void): Promise<void> {
    if (!this.active) return;
    const result = await work();
    this.admit(() => receive(result));
  }
}
