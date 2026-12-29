import { signal } from '@preact/signals-core';
import { Cancel, type Operations, type OwnerContext, type ThreadSummary } from '../../data/src';
import { RetainedBudget, RetainedMap, retainedStringBytes } from '../../data/src/retained-budget';

export const SENDER_TITLE_LIMIT = 16;
export type SenderTitle = { state: 'ready'; title: string } | { state: 'unresolved' | 'loading'; title?: undefined };
export type SenderPlace = { key: object; ids: readonly string[]; details: readonly string[] };
type Permission = { ids: Set<string>; attempted: Set<string>; wants: Set<string> };
type Flight = { id: string; lifetime: number; cancel: Cancel };

/** ADR-A285: one store-lived title cache; each asking place has its own allowance. */
export class SenderTitles {
  readonly values = signal<ReadonlyMap<string, SenderTitle>>(new Map());
  private readonly titles: RetainedMap<string, string>;
  private places = new Map<object, Permission>();
  private visible = new Set<string>();
  private queue = new Map<string, Permission[]>();
  private directory?: string;
  private instance?: string;
  private lifetime = 0;
  private available = false;
  private revision = 0;
  private flight?: Flight;
  private closed = false;

  constructor(private readonly ops: Pick<Operations, 'threadGet'>, private readonly owner: OwnerContext, budget = new RetainedBudget()) {
    this.titles = new RetainedMap(budget, () => void Promise.resolve().then(() => { if (!this.closed) this.publish(); }));
  }

  update(directory: string | undefined, instance: string | undefined, places: readonly SenderPlace[], cached: readonly ThreadSummary[] = [], available = !!instance): void {
    if (this.closed) return;
    const revision = ++this.revision;
    if (directory !== this.directory || instance !== this.instance) {
      this.lifetime++;
      this.places.clear();
    }
    if (directory !== this.directory) this.titles.clear();
    this.directory = directory;
    this.instance = instance;
    this.available = available;
    const next = new Map<object, Permission>();
    const visible = new Set<string>();
    const queue = new Map<string, Permission[]>();
    if (directory !== undefined) for (const { key, ids, details } of places) {
      const place = this.places.get(key) ?? { ids: new Set<string>(), attempted: new Set<string>(), wants: new Set<string>() };
      next.set(key, place);
      place.wants = new Set(details.filter(id => id.trim()));
      for (const id of ids) {
        if (!id.trim()) continue;
        visible.add(id);
        if (place.ids.size < SENDER_TITLE_LIMIT) place.ids.add(id);
        if (place.ids.has(id)) place.wants.add(id);
      }
      for (const id of place.wants) {
        visible.add(id);
        const waiting = queue.get(id);
        if (waiting) waiting.push(place);
        else queue.set(id, [place]);
      }
    }
    this.places = next;
    this.visible = visible;
    this.queue = queue;
    this.titles.select(visible);
    for (const row of cached) if (queue.has(row.thread_id) && typeof row.title === 'string' && this.titles.peek(row.thread_id) !== row.title) this.keep(row.thread_id, row.title);
    if (this.flight && !this.valid(this.flight)) this.flight.cancel.cancel();
    if (this.revision !== revision) return;
    this.publish();
    this.pump();
  }

  close(): void {
    this.closed = true;
    this.revision++;
    this.places.clear(); this.queue.clear(); this.visible.clear(); this.titles.clear();
    this.values.value = new Map();
    this.flight?.cancel.cancel();
  }

  private keep(id: string, title: string): void {
    this.titles.set(id, title, 64 + retainedStringBytes(id) + retainedStringBytes(title));
  }

  private valid(flight: Flight): boolean {
    return !this.closed && this.available && this.flight === flight && !flight.cancel.cancelled && flight.lifetime === this.lifetime && this.queue.has(flight.id);
  }

  private pump(): void {
    if (this.closed || !this.available || this.flight) return;
    const id = [...this.queue].find(([id, places]) => this.titles.peek(id) === undefined && places.some(place => !place.attempted.has(id)))?.[0];
    if (id === undefined) return;
    const flight = { id, lifetime: this.lifetime, cancel: new Cancel() };
    this.flight = flight;
    this.publish();
    void Promise.resolve().then(async () => {
      if (!this.valid(flight)) return;
      try {
        const result = await this.ops.threadGet({ owner: this.owner, threadId: id }, { cancel: flight.cancel });
        if (this.valid(flight) && result.ok && result.value.thread_id === id && this.titles.peek(id) === undefined) this.keep(id, result.value.title);
      } finally {
        if (this.valid(flight)) for (const place of this.queue.get(id)!) place.attempted.add(id);
      }
    }).catch(() => { /* Failure leaves the ID fallback in each asking place. */ }).finally(() => {
      if (this.flight === flight) this.flight = undefined;
      if (!this.closed) this.publish();
      this.pump();
    });
  }

  private publish(): void {
    const next = new Map<string, SenderTitle>();
    for (const id of this.visible) {
      const title = this.titles.peek(id);
      if (title !== undefined) next.set(id, { state: 'ready', title });
      else if (this.queue.has(id)) next.set(id, { state: this.flight?.id === id && this.valid(this.flight) ? 'loading' : 'unresolved' });
    }
    this.values.value = next;
  }
}
