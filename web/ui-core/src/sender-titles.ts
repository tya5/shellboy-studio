import { signal } from '@preact/signals-core';
import { Cancel, type Operations, type ThreadSummary } from '../../data/src';
import { RetainedBudget, RetainedMap, retainedStringBytes } from '../../data/src/retained-budget';
export const SENDER_TITLE_LIMIT = 16;
type RetainedTitle = { state: 'unresolved'; title?: undefined } | { state: 'ready'; title: string };
export type SenderTitle = RetainedTitle | { state: 'loading'; title?: undefined };
interface Entry { cacheVersion: number; id: string; attempted: boolean; title: RetainedTitle }
interface Flight { entry: Entry; scope: string; lifetime: number; cacheVersion: number; cancel: Cancel }
/** ADR-A285: one view-owned resolver; route/owner/explicit page alone reset the budget. */
export class SenderTitles {
  readonly values = signal<ReadonlyMap<string, SenderTitle>>(new Map());
  private readonly entries: RetainedMap<string, Entry>;
  private readonly history = new Set<string>();
  private detail: readonly string[] = [];
  private candidates = new Set<string>();
  private scope: string | undefined;
  private lifetime = 0;
  private updateRevision = 0;
  private attempts = 0;
  private flight: Flight | undefined;
  private closed = false;
  private pumping = false;
  constructor(private readonly ops: Pick<Operations, 'threadGet'>, private readonly owner: import("../../data/src").OwnerContext, budget = new RetainedBudget()) {
    this.entries = new RetainedMap(budget, (_id, entry) => {
      const flight = this.flight;
      // Eviction runs inside a budget batch; cancel only after that mutation finishes.
      if (flight?.entry === entry) void Promise.resolve().then(() => flight.cancel.cancel());
    }, true);
  }
  get candidateCount(): number { return this.history.size; }
  get attemptCount(): number { return this.attempts; }
  get inFlight(): number { return this.flight ? 1 : 0; }
  update(scope: string | undefined, ids: readonly string[], cached: readonly ThreadSummary[] = [], detailIds: readonly string[] = []): void {
    if (this.closed) return;
    const revision = ++this.updateRevision;
    const current = () => !this.closed && this.updateRevision === revision && this.scope === scope;
    if (scope !== this.scope) {
      this.scope = scope; this.lifetime++; this.entries.clear(); this.history.clear(); this.detail = []; this.candidates.clear(); this.attempts = 0;
      const oldFlight = this.flight;
      oldFlight?.cancel.cancel();
      if (!current()) return;
    }
    this.detail = scope === undefined ? [] : [...new Set(detailIds.filter(id => id.trim()))];
    const next = new Set(this.detail);
    if (scope !== undefined) for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) continue;
      if (this.history.size < SENDER_TITLE_LIMIT) this.history.add(id);
      if (this.history.has(id)) next.add(id);
    }
    this.candidates = next;
    this.entries.select(next);
    for (const id of next) if (!this.entries.peek(id)) this.keep({ cacheVersion: 0, id, attempted: false, title: { state: 'unresolved' } });
    if (scope === undefined) { this.publish(); return; }
    for (const id of this.candidates) {
      const entry = this.lookup(id);
      const hit = cached.find(row => row.thread_id === id);
      if (entry && hit && typeof hit.title === 'string' && (entry.title.state !== 'ready' || entry.title.title !== hit.title)) { entry.cacheVersion++; this.write(entry, { state: 'ready', title: hit.title }); }
    }
    this.publish(); if (current()) this.pump();
  }
  close(): void {
    this.closed = true; this.updateRevision++; this.lifetime++; this.scope = undefined; this.entries.clear(); this.history.clear(); this.detail = []; this.candidates.clear();
    this.flight?.cancel.cancel(); this.values.value = new Map();
  }
  private lookup(id: string): Entry | undefined {
    return this.candidates.has(id) ? this.entries.peek(id) : undefined;
  }
  private keep(entry: Entry): boolean {
    return this.entries.set(entry.id, entry, 128 + retainedStringBytes(entry.id) * 2 + retainedStringBytes(entry.title.title ?? '') * 2);
  }
  private write(entry: Entry, title: RetainedTitle): void {
    const old = entry.title;
    entry.title = title;
    if (!this.keep(entry)) entry.title = old;
  }
  private valid(f: Flight): boolean {
    return !this.closed && this.flight === f && !f.cancel.cancelled && this.scope === f.scope && this.lifetime === f.lifetime && this.entries.peek(f.entry.id) === f.entry;
  }
  private pump(): void {
    if (this.pumping || this.closed || !this.scope || this.flight) return;
    const entry = [...this.detail, ...this.candidates].map(id => this.lookup(id)).find(e => e && !e.attempted && e.title.state !== 'ready'
      && (this.detail.includes(e.id) || this.attempts < SENDER_TITLE_LIMIT));
    if (!entry) return;
    this.pumping = true;
    entry.attempted = true;
    if (this.history.has(entry.id)) this.attempts++;
    const f: Flight = { entry, scope: this.scope, lifetime: this.lifetime, cacheVersion: entry.cacheVersion, cancel: new Cancel() };
    this.flight = f;
    this.publish();
    // Ownership and cancellation are reserved before invoking transport (including reentrant doubles).
    Promise.resolve().then(async () => {
      if (!this.valid(f)) return;
      const result = await this.ops.threadGet({ owner: this.owner, threadId: entry.id }, { cancel: f.cancel });
      if (!this.valid(f) || entry.cacheVersion !== f.cacheVersion) return;
      if (result.ok && result.value.thread_id === entry.id && typeof result.value.title === 'string') {
        this.write(entry, { state: 'ready', title: result.value.title });
      }
    }).catch(() => { /* A rejected read leaves the retained title unresolved. */ }).finally(() => {
      const visible = this.valid(f) && entry.cacheVersion === f.cacheVersion && this.candidates.has(entry.id);
      if (this.flight === f) this.flight = undefined;
      if (visible) this.publish();
      this.pump();
    });
    this.pumping = false;
  }
  private publish(): void {
    const visible = new Map<string, SenderTitle>();
    const flight = this.flight;
    for (const id of this.candidates) {
      const entry = this.lookup(id);
      if (entry) visible.set(id, flight?.entry === entry && flight.cacheVersion === entry.cacheVersion
        && entry.title.state === 'unresolved' && this.valid(flight) ? { state: 'loading' } : entry.title);
    }
    this.values.value = visible;
  }
}
