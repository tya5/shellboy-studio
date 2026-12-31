import { displayThreadTitle } from "./threads";
import type { Translate } from "./i18n";
import { signal } from '@preact/signals-core';
import { Cancel, type Operations, type OwnerContext, type ThreadSummary } from '../../data/src';
import { RetainedBudget, RetainedMap, retainedStringBytes } from '../../data/src/retained-budget';

type TitleFact = Pick<ThreadSummary, 'title' | 'title_fallback'>;
type PendingTitle = { state: 'unresolved' | 'loading'; title?: undefined };
export type SenderTitle = { state: 'ready'; title: string } | PendingTitle;
type ReadyFact = TitleFact & { state: 'ready' };
type Flight = { id: string; lifetime: number; cancel: Cancel };

/** ADR-A285: one store-lived title cache and one serial reader for wanted IDs. */
export class SenderTitles {
  readonly values = signal<ReadonlyMap<string, ReadyFact | PendingTitle>>(new Map());
  private readonly titles: RetainedMap<string, ReadyFact>;
  private wanted = new Set<string>();
  private readonly concluded = new Set<string>();
  private directory?: string;
  private generation?: number;
  private lifetime = 0;
  private available = false;
  private revision = 0;
  private flight?: Flight;
  private closed = false;

  constructor(private readonly ops: Pick<Operations, 'threadGet'>, private readonly owner: OwnerContext, budget = new RetainedBudget()) {
    this.titles = new RetainedMap(budget, () => void Promise.resolve().then(() => { if (!this.closed) this.publish(); }));
  }

  update(directory: string | undefined, generation: number, ids: ReadonlySet<string>, cached: readonly ThreadSummary[] = [], available = true): void {
    if (this.closed) return;
    const revision = ++this.revision;
    if (directory !== this.directory || generation !== this.generation) {
      this.lifetime++;
      this.concluded.clear();
    }
    if (directory !== this.directory) this.titles.clear();
    this.directory = directory;
    this.generation = generation;
    this.available = available;
    this.wanted = directory === undefined ? new Set() : new Set(ids);
    for (const id of this.concluded) if (!this.wanted.has(id)) this.concluded.delete(id);
    this.titles.select(this.wanted);
    for (const row of cached) if (this.wanted.has(row.thread_id) && typeof row.title === 'string') this.keep(row.thread_id, row);
    if (this.flight && !this.valid(this.flight)) this.flight.cancel.cancel();
    if (this.revision !== revision) return;
    this.publish();
    this.pump();
  }

  display(id: string, t: Translate): SenderTitle | undefined {
    const fact = this.values.value.get(id);
    return fact?.state === 'ready' ? { state: 'ready', title: displayThreadTitle(t, fact) ?? fact.title } : fact;
  }

  close(): void {
    this.closed = true;
    this.revision++;
    this.concluded.clear(); this.wanted.clear(); this.titles.clear();
    this.values.value = new Map();
    this.flight?.cancel.cancel();
  }

  private keep(id: string, { title, title_fallback }: TitleFact): void {
    const old = this.titles.peek(id);
    if (old?.title === title && old.title_fallback === title_fallback) return;
    this.titles.set(id, { state: 'ready', title, ...(title_fallback && { title_fallback }) },
      64 + retainedStringBytes(id) + retainedStringBytes(title) + (title_fallback ? retainedStringBytes(title_fallback) : 0));
  }

  private valid(flight: Flight): boolean {
    return !this.closed && this.available && this.flight === flight && !flight.cancel.cancelled && flight.lifetime === this.lifetime && this.wanted.has(flight.id);
  }

  private pump(): void {
    if (this.closed || !this.available || this.flight) return;
    const id = [...this.wanted].find(id => this.titles.peek(id) === undefined && !this.concluded.has(id));
    if (id === undefined) return;
    const flight = { id, lifetime: this.lifetime, cancel: new Cancel() };
    this.flight = flight;
    this.publish();
    void Promise.resolve().then(async () => {
      if (!this.valid(flight)) return;
      try {
        const result = await this.ops.threadGet({ owner: this.owner, threadId: id }, { cancel: flight.cancel });
        if (this.valid(flight) && result.ok && result.value.thread_id === id && this.titles.peek(id) === undefined) this.keep(id, result.value);
      } finally {
        if (this.valid(flight)) this.concluded.add(id);
      }
    }).catch(() => { /* Failure leaves the ID fallback. */ }).finally(() => {
      if (this.flight === flight) this.flight = undefined;
      if (!this.closed) this.publish();
      this.pump();
    });
  }

  private publish(): void {
    const next = new Map<string, ReadyFact | PendingTitle>();
    for (const id of this.wanted) {
      const title = this.titles.peek(id);
      if (title !== undefined) next.set(id, title);
      else next.set(id, { state: this.flight?.id === id && this.valid(this.flight) ? 'loading' : 'unresolved' });
    }
    this.values.value = next;
  }
}
