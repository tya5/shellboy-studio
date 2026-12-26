import type { CopyStorage } from "../data/src/session-copy";

/**
 * A tab's session storage for tests (Studio #650): one per tab, kept over a reload of that tab, copied once when the
 * browser duplicates the tab. `refuse` makes writes and/or removals throw, as a full or blocked storage does.
 */
export class MemoryStorage implements CopyStorage {
  readonly items = new Map<string, string>();
  refuse: { set?: boolean; remove?: boolean } = {};
  get length() { return this.items.size; }
  key(index: number): string | null { return [...this.items.keys()][index] ?? null; }
  getItem(key: string): string | null { return this.items.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (this.refuse.set) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    if (this.refuse.remove) throw new DOMException("Storage is blocked.", "SecurityError");
    this.items.delete(key);
  }
  /** The copy a duplicated tab starts with; independent from then on. */
  duplicate(): MemoryStorage {
    const copy = new MemoryStorage();
    for (const [key, value] of this.items) copy.items.set(key, value);
    return copy;
  }
}
