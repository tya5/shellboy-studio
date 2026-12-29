import { batch, computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { LiveText, type LiveFrame, type Preview, type PreviewDiscardReason, type Schedule } from './live';
import type { AttemptOutputLimit, ReplyPosition } from './protocol';

import { RetainedMap, retainedStringBytes, type RetainedBudget } from './retained-budget';

const MAX_PUBLICATION_PASSES = 8;
export type HandoffStatus = 'streaming' | 'ended';
export interface HandoffRecord {
  readonly key: string;
  readonly attemptId: string;
  readonly replyId?: string;
  readonly clientOrdinal: number;
  readonly inputThroughNodeId?: string | null;
  readonly inputOperationId?: string;
  /** Core's placement from the latest declaration frame, valid only at its revision (#538). */
  readonly position?: ReplyPosition;
  readonly text: string;
  readonly incomplete: boolean;
  readonly status: HandoffStatus;
  /** Only the owner's typed attempt_end can establish saved adoption. */
  readonly adopted?: true;
  readonly outputLimit?: AttemptOutputLimit;
}
interface Held {
  baseBytes: number; token: symbol; unpin: () => void; source: LiveText; stop: () => void; record: HandoffRecord
}
/** One reply's identity: Core's reply ID, else the unkeyed attempt. A delegated attempt streams several replies (#529). */
const recordKey = (attemptId: string, replyId: string | undefined): string => replyId ?? `handoff:${attemptId}`;
/** The record with the frame's placement; an unchanged placement keeps the record. */
const placed = (record: HandoffRecord, position: ReplyPosition | undefined): HandoffRecord => {
  const { position: held, ...rest } = record;
  if (position === undefined) return held === undefined ? record : rest;
  return held?.revision === position.revision && held.ordinal === position.ordinal ? record : { ...rest, position };
};

/** One ledger per watched Thread. No queue, spill, or timer; retained bytes are bounded. */
export class Handoff {
  private held: Held[] = [];
  private readonly payloads: RetainedMap<symbol, true>;
  private readonly terminal: RetainedMap<string, true>;
  private retiring: Pick<Held, "token" | "unpin">[] = [];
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
    const records = this.records.value;
    const r = records.find(r => r.key === this.active) ?? (this.replacing ? records.at(-1) : undefined);
    return r ? { kind: 'live', attemptId: r.attemptId, text: r.text, incomplete: r.incomplete, ending: r.status !== 'streaming' } : { kind: 'none', ...(this.discarded.value ? { discarded: this.discarded.value } : {}) };
  });
  constructor(private readonly schedule: Schedule, private readonly nextOrdinal: () => number, budget: RetainedBudget) {
    this.payloads = new RetainedMap(budget);
    this.terminal = new RetainedMap(budget);
  }
  get epoch(): number { return this.epochState.peek(); }
  advanceEpoch(): void { this.epochState.value = this.epochState.peek() + 1; }

  apply(frame: LiveFrame): void {
    const key = recordKey(frame.attempt_id, frame.reply_id);
    if (this.terminalBlocked || this.terminal.peek(key)) return;
    let h = this.held.find(h => h.record.key === key);
    if (h && this.active !== key && h.record.status !== "streaming") return;
    if (!h) {
      const baseBytes = 512 + retainedStringBytes(key) + retainedStringBytes(frame.attempt_id)
        + retainedStringBytes(frame.input_through_node_id ?? '') + retainedStringBytes(frame.input_operation_id ?? '');
      const token = Symbol();
      if (!this.payloads.set(token, true, baseBytes)) { this.overflowSig.value = true; return; }
      const unpin = this.payloads.pin(token);
      if (this.active) this.finish();
      const source = new LiveText(this.schedule);
      const record: HandoffRecord = Object.freeze({ key, attemptId: frame.attempt_id, clientOrdinal: this.nextOrdinal(), ...(frame.reply_id !== undefined ? { replyId: frame.reply_id } : {}), ...(frame.input_through_node_id !== undefined ? { inputThroughNodeId: frame.input_through_node_id } : {}), ...(frame.input_operation_id !== undefined ? { inputOperationId: frame.input_operation_id } : {}), ...(frame.position ? { position: frame.position } : {}), text: '', incomplete: frame.gap, status: 'streaming' });
      h = { baseBytes, token, unpin, source, stop: () => {}, record };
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
    this.active = key;
    const held = h;
    const record = placed(held.record, frame.position);
    if (record !== held.record) { this.updateRecord(held, record); this.publish(); }
    held.source.apply(frame, (before, additional) => {
      // The published prefix and the pending assembly may differ until the next tick.
      const bytes = held.baseBytes + retainedStringBytes(held.record.text)
        + retainedStringBytes(before) + retainedStringBytes(additional);
      if (this.payloads.set(held.token, true, bytes)) return true;
      this.overflowSig.value = true;
      return false;
    });
  }
  end(attemptId: string, outcome: "adopted" | "not_adopted", outputLimit?: AttemptOutputLimit | null, replyId?: string): void {
    const key = recordKey(attemptId, replyId);
    const held = this.held.find(h => h.record.key === key);
    if (this.terminal.peek(key)) return;
    if (!this.terminalBlocked && this.terminal.set(key, true, 64 + retainedStringBytes(key))) {
      this.terminal.pin(key);
    } else if (!this.terminalBlocked) {
      // Without dedup evidence, accepting a later preview could resurrect this attempt.
      this.terminalBlocked = true;
      this.overflowSig.value = true;
      this.advanceEpoch();
    }
    if (outcome === "adopted" && held) {
      this.updateRecord(held, { ...held.record, status: "ended", adopted: true, ...(outputLimit?.stop ? { outputLimit } : {}) });
      if (this.active === key) this.active = undefined;
      this.publish();
      held.source.finish();
    } else if (outcome === "not_adopted") {
      if (this.active === key) this.active = undefined;
      if (!held?.record.replyId) this.releaseAccepted(key);
      else held.source.finish();
    }
  }

  finish(): void {
    const h = this.held.find(h => h.record.key === this.active);
    // Text availability does not settle a keyed reply.
    if (h && h.record.replyId === undefined) h.source.finish();
  }
  /** Release a record by its key after accepted-window ownership is published. */
  releaseAccepted(key: string): void {
    const h = this.held.find(h => h.record.key === key);
    if (!h) return;
    h.stop(); h.source.cancelPublication();
    this.held = this.held.filter(x => x !== h);
    this.publish(); this.dropPayload(h);
  }

  /**
   * The live source is lost (owner change, reconnect, resync). A keyed reply with published text
   * keeps that text, frozen, until releaseAccepted runs for its committed node; nothing else
   * frees it while a view holds this ledger.
   */
  discard(reason: PreviewDiscardReason): void {
    batch(() => {
      if (reason !== "resync") this.advanceEpoch();
      this.discarded.value = reason;
      this.replacing = reason === "resync" && this.sig.peek().length > 0;
      this.terminal.clear(); this.terminalBlocked = false;
      if (!this.replacing) this.releaseRetiring();
      const kept: Held[] = [];
      for (const h of this.held) {
        h.stop(); h.source.discard(reason);
        if (h.record.replyId !== undefined && h.record.text !== '') {
          this.updateRecord(h, { ...h.record, status: "ended" });
          kept.push(h);
        } else if (this.replacing && this.sig.peek().includes(h.record)) this.retiring.push({ token: h.token, unpin: h.unpin });
        else this.dropPayload(h);
      }
      this.held = kept; this.active = undefined;
      this.overflowSig.value = false; this.publish();
    });
  }
  cancelPublications(): void { for (const h of this.held) h.source.cancelPublication(); }

  /** The last consumer released this ledger; no view remains to show any record. */
  close(): void {
    batch(() => {
      this.advanceEpoch();
      this.terminal.clear(); this.terminalBlocked = false;
      this.releaseRetiring();
      for (const h of this.held) { h.stop(); h.source.discard("connection_closed"); this.dropPayload(h); }
      this.held = []; this.active = undefined; this.replacing = false;
      this.overflowSig.value = false; this.publish();
    });
  }
  captureReplacement(): readonly HandoffRecord[] | undefined {
    if (!this.replacing) return;
    for (const held of this.held) held.source.flush();
    return this.held.map(held => held.record);
  }
  commitReplacement(): void {
    this.replacing = false;
    this.publish(); this.releaseRetiring();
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
