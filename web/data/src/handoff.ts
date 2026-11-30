import { batch, computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { LiveText, type LiveFrame, type Preview, type PreviewDiscardReason, type Schedule } from './live';
import type { AttemptOutputLimit, HistoryItem, OwnMessageDetails } from './protocol';

import { RetainedMap, retainedStringBytes, type RetainedBudget } from './retained-budget';

const MAX_PUBLICATION_PASSES = 8;
// Core v0.19.0 (ee82d3d31): src/app.rs:549 generates the instance UUID;
// src/control/receipt.rs:123-149 adds the decimal u64 roll and nonce UUID.
// Studio src/ws.rs:426-439 forwards that minted ID; src/control/db.rs:2383
// in Core creates the saved message UUID returned by message.send.
const UUID_ASCII = 36;
const RECEIPT_ASCII = UUID_ASCII + ".".length + "18446744073709551615".length + ":".length + UUID_ASCII;
const asciiSlot = (length: number) => 32 + 2 * length;
const OWN_HINT_UNITS = 512;
// Core #504 (318dba732): docs/design/protocol-versions/next-504.md:5-9,
// src/config/validation.rs:121-132, src/protocol.rs:24. The decoded name
// has at most 256 UTF-8 bytes, hence at most 256 UTF-16 units. The retained
// string charge is the larger of UTF-8 and twice UTF-16, worst case ASCII.
const NOTICE_CONNECTION_UTF8_BYTES = 256;
const noticeEncoder = new TextEncoder();
const stringSlot = (units: number) => 32 + 3 * units;
type TerminalFact = { outcome?: "adopted" | "not_adopted"; outputLimit?: AttemptOutputLimit };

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
export interface PendingOwnMessage {
  readonly threadId: string;
  readonly scope: string;
  readonly operationId: string; // Stable local row and reservation key.
  readonly receiptId?: string;
  readonly text: string;
  readonly phase: "sending" | "accepted" | "failed" | "unconfirmed" | "saved";
  readonly messageId?: string;
  readonly foregroundHeld?: boolean;
  readonly heldAtAcceptance?: { hint?: string; operationId?: string };
  readonly plainMessageSend?: true;
  readonly clientOrdinal: number;
}

interface Held {
  baseBytes: number; token: symbol; unpin: () => void; attemptId: string; source: LiveText; stop: () => void; record: HandoffRecord
}

/** One ledger per watched Thread. No queue, spill, or timer; retained bytes are bounded. */
export class Handoff {
  private readonly own = signal<readonly PendingOwnMessage[]>([]);
  readonly ownRows: ReadonlySignal<readonly PendingOwnMessage[]> = this.own;
  readonly ownPending = computed(() => this.own.value.find(row => row.phase !== "accepted" && row.phase !== "saved"));
  readonly ownAccepted = computed(() => this.own.value.filter(row => row.phase === "accepted"));
  private readonly ownTokens = new Map<string, { token: symbol; unpin: () => void }>();

  putOwn(row: PendingOwnMessage): boolean {
    const previous = this.own.peek().find(old => old.operationId === row.operationId);
    if (previous?.phase === "saved") return false;
    const charge = this.ownTokens.get(row.operationId);
    const token = charge?.token ?? Symbol();
    if (!charge) {
      const bytes = 512 + (2 * asciiSlot(RECEIPT_ASCII) + asciiSlot(UUID_ASCII)) + stringSlot(OWN_HINT_UNITS)
        + [row.threadId, row.scope, row.operationId, row.text].reduce((sum, value) => sum + retainedStringBytes(value), 0);
      if (!this.payloads.set(token, true, bytes)) return false;
      this.ownTokens.set(row.operationId, { token, unpin: this.payloads.pin(token) });
    } else if (previous?.text !== row.text || previous.threadId !== row.threadId || previous.scope !== row.scope) return false;
    const held = row.heldAtAcceptance;
    const frozen = Object.freeze(held ? { ...row, heldAtAcceptance: {
      hint: held.hint?.slice(0, OWN_HINT_UNITS),
      operationId: held.operationId,
    } } : row);
    this.own.value = previous ? this.own.peek().map(old => old === previous ? frozen : old) : [...this.own.peek(), frozen];
    return true;
  }

  removeOwn(operationId: string): void {
    const charge = this.ownTokens.get(operationId);
    if (!charge) return;
    this.ownTokens.delete(operationId);
    this.dropPayload(charge);
    this.own.value = this.own.peek().filter(row => row.operationId !== operationId);
  }

  observeOwnReceipt(fact: OwnMessageDetails, currentHint: boolean): void {
    const matches = this.own.peek().filter(row => row.phase === "accepted" && row.messageId === fact.message_id && row.threadId === fact.thread_id);
    if (matches.length !== 1) return;
    const row = matches[0]!;
    if (fact.delivery_status === "applied") this.settleOwn(row, fact.message_id);
    else if (currentHint && Boolean(row.foregroundHeld) !== fact.foregroundHeld) this.putOwn({ ...row, foregroundHeld: fact.foregroundHeld });
  }

  settleOwn(row: PendingOwnMessage, messageId: string): void {
    if (row.phase !== "saved" && this.own.peek().includes(row) && (!row.messageId || row.messageId === messageId)) {
      this.putOwn({ ...row, messageId, phase: "saved", foregroundHeld: undefined, heldAtAcceptance: undefined });
    }
  }

  placeOwn(row: PendingOwnMessage, messageId: string): void {
    if (row.phase === "saved" && row.messageId === messageId && this.own.peek().includes(row)) this.removeOwn(row.operationId);
  }

  private held: Held[] = [];
  private readonly payloads: RetainedMap<symbol, true>;
  private readonly terminal: RetainedMap<string, TerminalFact>;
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
    if (this.terminal.peek(frame.attempt_id)?.outcome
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
      if (!this.admitTerminal(frame.attempt_id)) { this.dropPayload({ token, unpin }); return; }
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
    batch(() => {
      for (const row of rows) {
        const id = row.kind === "assistant_response" ? row.provenance?.attempt_id : undefined;
        if (id) this.end(id, "adopted");
        if (row.kind !== "user" || !row.node_id) continue;
        const receipt = row.provenance?.client_operation_id;
        const matches = this.own.peek().filter(send => send.messageId === row.node_id
          || receipt !== undefined && send.receiptId === receipt);
        const match = matches.length === 1 ? matches[0] : undefined;
        if (match && (receipt === undefined || match.receiptId === undefined || match.receiptId === receipt)) this.settleOwn(match, row.node_id);
      }
    });
  }

  subscribeSaved(listener: (attemptId: string) => void): () => void {
    this.savedListeners.add(listener);
    return () => { this.savedListeners.delete(listener); };
  }

  outputLimitFor(attemptId: string): AttemptOutputLimit | undefined {
    return this.terminal.get(attemptId)?.outputLimit;
  }

  private terminalBytes(attemptId: string): number {
    return 144 + retainedStringBytes(attemptId) + asciiSlot(NOTICE_CONNECTION_UTF8_BYTES);
  }

  private admitTerminal(attemptId: string): boolean {
    if (this.terminal.peek(attemptId)) return true;
    if (this.terminalBlocked) return false;
    if (!this.terminal.set(attemptId, {}, this.terminalBytes(attemptId))) {
      this.terminalBlocked = true;
      this.overflowSig.value = true;
      this.advanceEpoch();
      return false;
    }
    this.terminal.pin(attemptId);
    return true;
  }

  /** State retires here; a saved body can remain for the display to swap in place. */
  end(attemptId: string, outcome: "adopted" | "not_adopted", outputLimit?: AttemptOutputLimit | null): void {
    batch(() => {
      if (!this.admitTerminal(attemptId)) return;
      const prior = this.terminal.peek(attemptId)!;
      // An older or incompatible owner can report an out-of-contract name.
      // Settle the outcome without retaining that notice; never rewrite the name.
      const notice = outcome === "adopted" && outputLimit?.stop
        && outputLimit.connection.length <= NOTICE_CONNECTION_UTF8_BYTES
        && noticeEncoder.encode(outputLimit.connection).byteLength <= NOTICE_CONNECTION_UTF8_BYTES ? {
        stop: true, sent_max_tokens: outputLimit.sent_max_tokens, source: outputLimit.source,
        connection: outputLimit.connection,
      } : undefined;
      if (prior.outcome && (prior.outcome !== "adopted" || !notice || prior.outputLimit)) return;
      this.terminal.set(attemptId, { outcome, outputLimit: notice }, this.terminalBytes(attemptId));
      if (prior.outcome) {
        for (const held of [...this.held, ...this.retiring]) {
          if (held.attemptId === attemptId) this.updateRecord(held, { ...held.record, outputLimit: notice });
        }
        if (this.replacing) this.sig.value = this.sig.peek().map(record => this.retiring.find(h => h.attemptId === record.attemptId)?.record ?? record);
        this.publish();
        return;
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
          status: "saved", ...(notice ? { outputLimit: notice } : {}) });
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
      if (_reason === "owner_restarted") {
        this.terminal.clear(); this.terminalBlocked = false;
        for (const id of this.ownTokens.keys()) this.removeOwn(id);
      }
      const keep = _reason === "owner_restarted" ? [] : this.retiring.filter(h => h.record.status === "saved");
      if (!this.replacing) {
        for (const entry of this.retiring) if (!keep.includes(entry)) this.dropPayload(entry);
        this.retiring = [];
      }
      for (const h of this.held) {
        h.stop(); h.source.discard(_reason);
        if (this.replacing && this.sig.peek().includes(h.record)) this.retiring.push(h);
        else if (_reason !== "owner_restarted" && h.record.status === "saved") keep.push(h);
        else this.dropPayload(h);
      }
      this.held = this.replacing ? [] : keep; this.active = undefined;
      this.overflowSig.value = this.terminalBlocked; this.publish();
    });
  }
  get hasRetained(): boolean {
    return this.own.peek().length > 0 || this.sig.peek().length > 0 || this.terminalBlocked || !this.terminal.keys().next().done;
  }

  close(): void { this.discard("owner_restarted"); }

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
