/** One accepted owner's Thread intents. Retirement dismisses receipts, not sent writes. */
export class ThreadActionScope {
  #active = true;
  #retireListeners = new Set<() => void>();
  retire(): void {
    this.#active = false;
    for (const listener of this.#retireListeners) listener();
    this.#retireListeners.clear();
  }

  onRetire(listener: () => void): () => void {
    this.#retireListeners.add(listener);
    return () => { this.#retireListeners.delete(listener); };
  }

  admit(work: () => void): void {
    if (this.#active) work();
  }

  async submit<T>(work: () => Promise<T>, receive: (value: T) => void): Promise<void> {
    if (!this.#active) return;
    const result = await work();
    this.admit(() => receive(result));
  }
}
