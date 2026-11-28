import { Cancel } from "../../data/src";
import { RetainedMap, retainedStringBytes, type RetainedBudget } from "../../data/src/retained-budget";
import { signal } from "@preact/signals-core";

export interface BodyState {
  text: string | undefined;
  loading: boolean;
  error: string | undefined;
  continuation?: string;
  budgetLimited?: boolean;
}

export interface BodyLocation { nodeId: string; ordinal: number | undefined }

export class RetainedBodies {
  private readonly entries: RetainedMap<string, BodyState>;
  constructor(budget: RetainedBudget) { this.entries = new RetainedMap(budget); }
  get(key: string) { return this.entries.get(key); }
  peek(key: string) { return this.entries.peek(key); }
  touch(key: string) { this.entries.touch(key); }
  set(key: string, body: BodyState | undefined): boolean {
    if (!body) { this.entries.delete(key); return true; }
    const bytes = 64 + retainedStringBytes(key) + [body.text, body.error, body.continuation].reduce((n, s) => n + (s === undefined ? 0 : retainedStringBytes(s)), 0);
    return this.entries.set(key, body, bytes);
  }
  pin(key: string) { return this.entries.pin(key); }
  clear() { this.entries.clear(); }
}

/** Per-view read lifetime; saved bodies are shared across window and detail views. */
export class HistoryBodies {
  readonly reads = new Map<string, { position: BodyLocation; manualAuthorized: boolean; cancel: Cancel }>();
  // Feedback must remain representable when the payload ledger refuses even the first page.
  private readonly refused = signal<string | undefined>(undefined);
  private static readonly pressure: BodyState = { text: undefined, loading: false, error: undefined, budgetLimited: true };
  private closed = false;
  constructor(private readonly store: RetainedBodies) {}
  static key(nodeId: string, variant?: string) { return JSON.stringify([nodeId, variant]); }
  get(nodeId: string, variant?: string) {
    const key = HistoryBodies.key(nodeId, variant);
    const body = this.store.get(key);
    return this.refused.value === key ? { ...HistoryBodies.pressure, ...body, budgetLimited: true } : body;
  }
  refuse(key: string) { if (!this.closed) this.refused.value = key; }
  clearRefusal(key: string) { if (this.refused.peek() === key) this.refused.value = undefined; }
  peek(key: string) { return this.store.peek(key); }
  touch(key: string) { this.store.touch(key); }
  pin(key: string) { return this.store.pin(key); }
  set(key: string, body: BodyState | undefined) { return !this.closed && this.store.set(key, body); }
  reconcile(ordinalOf: (position: BodyLocation) => number | undefined) {
    for (const [key, read] of this.reads) {
      const ordinal = ordinalOf(read.position);
      if (ordinal !== undefined) { read.position.ordinal = ordinal; continue; }
      read.cancel.cancel();
      this.reads.delete(key);
    }
  }
  dispose() {
    this.reconcile(() => undefined);
    this.closed = true;
  }
}
