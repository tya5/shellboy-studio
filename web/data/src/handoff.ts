import { batch, computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { LiveText, type LiveFrame, type Preview, type PreviewDiscardReason, type Schedule } from './live';
import type { AttemptOutputLimit, HistoryItem } from './protocol';

import { RetainedMap, retainedStringBytes, type RetainedBudget } from './retained-budget';

const MAX_PUBLICATION_PASSES = 8;
export type HandoffStatus = 'streaming' | 'ended' | 'saved';
export interface HandoffRecord {
  readonly key: string;
  readonly attemptId: string;
  readonly clientOrdinal: number;
  readonly inputThroughNodeId?: string | null;
  readonly text: string;
  readonly incomplete: boolean;
  readonly status: HandoffStatus;
  readonly outputLimit?: AttemptOutputLimit;
}
interface Held {
  baseBytes: number; token: symbol; unpin: () => void; attemptId: string; source: LiveText; stop: () => void; record: HandoffRecord
}

/** One ledger per watched Thread. No queue, spill, or timer; retained bytes are bounded. */
export class Handoff {
  private held: Held[] = [];
  private readonly payloads: RetainedMap<symbol, true>;
  private readonly terminal: RetainedMap<string, true>;
  private retiring: Held[] = [];
  private readonly savedListeners = new Set<(attemptId: string) => void>();
  private terminalBlocked = false;

  private replacing = false;
  private active: string | undefined;
  /** Canonical owner-lifetime epoch; the public view is read-only. */
  private readonly epochState = signal(0);
  readonly epochSignal: ReadonlySignal<number> = this.epochState;
  private readonly discarded = signal<PreviewDiscardReason | undefined>(undefined);
  private publishing = false;
  private publicationDirty = false;
  private readonly sig = signal<readonly HandoffRecord[]>([]);
  readonly records: ReadonlySignal<readonly HandoffRecord[]> = this.sig;
  private readonly overflowSig = signal(false);
  readonly overflow: ReadonlySignal<boolean> = this.overflowSig;
  readonly preview: ReadonlySignal<Preview> = computed(() => {
    const records = this.records.value.filter(record => record.status !== "saved");
    const r = records.find(r => r.attemptId === this.active) ?? (this.replacing ? records.at(-1) : undefined);
    return r ? { kind: 'live', attemptId: r.attemptId, text: r.text, incomplete: r.incomplete, ending: r.status !== 'streaming' } : { kind: 'none', ...(this.discarded.value ? { discarded: this.discarded.value } : {}) };
  });
  constructor(private readonly schedule: Schedule, private readonly nextOrdinal: () => number, budget: RetainedBudget) {
    this.payloads = new RetainedMap(budget);
    this.terminal = new RetainedMap(budget);
  }
  get epoch(): number { return this.epochState.peek(); }
  advanceEpoch(): void { this.epochState.value = this.epochState.peek() + 1; }

  apply(frame: LiveFrame): void {
    if (this.terminalBlocked || this.terminal.peek(frame.attempt_id)
      || this.retiring.some(h => h.attemptId === frame.attempt_id && h.record.status === "saved")) return;
    let h = this.held.find(h => h.attemptId === frame.attempt_id);
    if (h && this.active !== h.attemptId && h.record.status !== "streaming") return;
    if (!h) {
      const key = `handoff:${frame.attempt_id}`;
      const baseBytes = 512 + retainedStringBytes(key) + retainedStringBytes(frame.attempt_id)
        + retainedStringBytes(frame.input_through_node_id ?? '');
      const token = Symbol();
      if (!this.payloads.set(token, true, baseBytes)) { this.overflowSig.value = true; return; }
      const unpin = this.payloads.pin(token);
      if (this.active) this.finish();
      const source = new LiveText(this.schedule);
      const record: HandoffRecord = Object.freeze({ key, attemptId: frame.attempt_id, clientOrdinal: this.nextOrdinal(), ...(frame.input_through_node_id !== undefined ? { inputThroughNodeId: frame.input_through_node_id } : {}), text: '', incomplete: frame.gap, status: 'streaming' });
      h = { baseBytes, token, unpin, attemptId: frame.attempt_id, source, stop: () => {}, record };
      const held = h;
      this.held.push(h);
      h.stop = source.preview.subscribe(p => {
        if (p.kind !== 'live' || !this.held.includes(held)) return;
        this.updateRecord(held, { ...held.record, text: p.text, incomplete: p.incomplete, status: p.ending ? 'ended' : 'streaming' });
        this.payloads.set(held.token, true, held.baseBytes + retainedStringBytes(p.text));
        this.publish();
      });
    }
    this.discarded.value = undefined;
    this.active = frame.attempt_id;
    const held = h;
    held.source.apply(frame, (before, additional) => {
      // The published prefix and the pending assembly may differ until the next tick.
      const bytes = held.baseBytes + retainedStringBytes(held.record.text)
        + retainedStringBytes(before) + retainedStringBytes(additional);
      if (this.payloads.set(held.token, true, bytes)) return true;
      this.overflowSig.value = true;
      return false;
    });
  }
  /** Only saved assistant provenance can retire a preview discovered in history. */
  observeSaved(rows: readonly HistoryItem[]): void {
    if (!this.held.length && !this.retiring.length) return;
    const provisional = new Set([...this.held, ...this.retiring].map(record => record.attemptId));
    batch(() => {
      for (const row of rows) {
        const id = row.kind === "assistant_response" ? row.provenance?.attempt_id : undefined;
        if (id && provisional.delete(id)) this.end(id, "adopted");
      }
    });
  }

  subscribeSaved(listener: (attemptId: string) => void): () => void {
    this.savedListeners.add(listener);
    return () => { this.savedListeners.delete(listener); };
  }

  /** State retires here; a saved body can remain for the display to swap in place. */
  end(attemptId: string, outcome: "adopted" | "not_adopted", outputLimit?: AttemptOutputLimit | null): void {
    if (this.terminal.peek(attemptId)) return;
    batch(() => {
      if (!this.terminalBlocked && this.terminal.set(attemptId, true, 64 + retainedStringBytes(attemptId))) {
        this.terminal.pin(attemptId);
      } else if (!this.terminalBlocked) {
        // Without dedup evidence, accepting a later preview could resurrect this attempt.
        this.terminalBlocked = true;
        this.overflowSig.value = true;
        this.advanceEpoch();
      }
      if (this.active === attemptId) this.active = undefined;
      if (outcome === "not_adopted") {
        this.releaseText(attemptId);
        return;
      }
      const matches = [...this.held, ...this.retiring].filter(h => h.attemptId === attemptId && h.record.status !== "saved");
      for (const held of matches) {
        held.source.finish();
        const final = held.source.preview.peek();
        held.stop();
        held.source.discard("resync");
        this.updateRecord(held, { ...held.record, ...(final.kind === "live" ? { text: final.text, incomplete: final.incomplete } : {}),
          status: "saved", ...(outputLimit?.stop ? { outputLimit } : {}) });
        this.payloads.set(held.token, true, held.baseBytes + retainedStringBytes(held.record.text));
      }
      if (this.replacing) this.sig.value = this.sig.peek().map(record =>
        this.retiring.find(h => h.attemptId === record.attemptId)?.record ?? record);
      this.publish();
      if (matches.length) for (const listener of this.savedListeners) listener(attemptId);
    });
  }

  /** A view has placed the saved counterpart; release only the retained display text. */
  releasePlaced(attemptId: string): void {
    if ([...this.held, ...this.retiring].some(h => h.attemptId === attemptId && h.record.status === "saved")) this.releaseText(attemptId);
  }

  private releaseText(attemptId: string): void {
    for (const held of this.held.filter(h => h.attemptId === attemptId)) {
      held.stop(); held.source.discard("resync"); this.dropPayload(held);
    }
    for (const held of this.retiring.filter(h => h.attemptId === attemptId)) this.dropPayload(held);
    this.held = this.held.filter(h => h.attemptId !== attemptId);
    this.retiring = this.retiring.filter(h => h.attemptId !== attemptId);
    if (this.replacing && this.sig.peek().some(record => record.attemptId === attemptId))
      this.sig.value = this.sig.peek().filter(record => record.attemptId !== attemptId);
    this.publish();
  }

  finish(): void {
    const h = this.held.find(h => h.attemptId === this.active);
    if (h) h.source.finish();
  }

  discard(_reason: PreviewDiscardReason): void {
    batch(() => {
      if (_reason !== "resync") this.advanceEpoch();
      this.discarded.value = _reason;
      this.replacing = _reason === "resync" && this.sig.peek().length > 0;
      this.terminal.clear(); this.terminalBlocked = false;
      if (!this.replacing) this.releaseRetiring();
      for (const h of this.held) {
        h.stop(); h.source.discard(_reason);
        if (this.replacing && this.sig.peek().includes(h.record)) this.retiring.push(h);
        else this.dropPayload(h);
      }
      this.held = []; this.active = undefined;
      this.overflowSig.value = false; this.publish();
    });
  }
  captureReplacement(): readonly HandoffRecord[] | undefined {
    if (!this.replacing) return;
    for (const held of this.held) held.source.flush();
    return this.replacement().map(held => held.record);
  }
  commitReplacement(): void {
    const keep = this.replacement();
    for (const held of [...this.retiring, ...this.held]) if (!keep.includes(held)) this.dropPayload(held);
    this.retiring = [];
    this.held = keep;
    this.replacing = false;
    this.publish();
  }
  private replacement(): Held[] {
    const saved = this.retiring.filter(held => held.record.status === "saved");
    const ids = new Set(saved.map(held => held.attemptId));
    return [...saved, ...this.held.filter(held => !ids.has(held.attemptId))];
  }
  private sameOwnRecord(a: HandoffRecord, b: HandoffRecord): boolean {
    const entries = (value: HandoffRecord) => Object.entries(value);
    const left = entries(a), right = entries(b);
    return left.length === right.length && left.every(([key, value]) => right.some(([other, otherValue]) => key === other && Object.is(value, otherValue)));
  }
  /** All own keys define the current live source identity. */
  private updateRecord(held: Held, next: HandoffRecord): HandoffRecord {
    const previous = held.record;
    if (this.sameOwnRecord(previous, next)) return previous;
    held.record = Object.freeze(next);
    return held.record;
  }
  private dropPayload(held: Pick<Held, "token" | "unpin">): void {
    this.payloads.delete(held.token);
    held.unpin();
  }
  private releaseRetiring(): void {
    for (const entry of this.retiring) this.dropPayload(entry);
    this.retiring = [];
  }
  private publish(): void {
    this.publicationDirty = true;
    if (this.replacing || this.publishing) return;
    this.publishing = true;
    try {
      // Coalesce nested mutations without recursive notification or a queued task.
      for (let pass = 0; pass < MAX_PUBLICATION_PASSES; pass++) {
        this.publicationDirty = false;
        const latest = this.held.map(h => h.record);
        const current = this.sig.peek();
        if (latest.length !== current.length || latest.some((record, i) => record !== current[i])) this.sig.value = latest;
        if (!this.publicationDirty) return;
      }
      // A continuously mutating observer cannot keep old capture authority alive.
      this.advanceEpoch();
      this.overflowSig.value = true;
    } finally { this.publishing = false; }
  }
}
