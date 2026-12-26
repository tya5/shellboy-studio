import { batch, computed, signal, type ReadonlySignal } from '@preact/signals-core';
import { Cancel, layerIdentity, type InstructionLayer, type LayerWrite, type OpError, type Operations, type PageTransport } from '../../data/src';
import { followTransport, initialLifecycle, readActivity, ReadLifecycle, type Lifecycle, type ReadResult, type Request } from '../../data/src/read-lifecycle';
import { retainedStringBytes, type RetainedBudget } from '../../data/src/retained-budget';
import { readFailed } from './accepted-page';

export type WriteState = { kind: 'writing' | 'awaiting'; target: string } | { kind: 'done' }
  | { kind: 'failed'; target: string; error: OpError } | { kind: 'unavailable'; target: string };
/** What a page asks: the scope's layers (`thread`, none for Core and Project) and the marks that ask them again. */
export type InstructionDemand = { thread?: string; hint: number; revision?: number };
/** The store as the layers see it: the qualified owner lifecycle, whether a read can start, and the live instance. */
export type InstructionSource = { observePageTransport(notify: (event: PageTransport) => void): () => void; readable(): boolean; instance(): string | undefined };
type Rows = readonly InstructionLayer[];
const invalid = (message: string): OpError => ({ kind: 'invalid_response', message });
const target = (write: LayerWrite) => write.kind === 'add' ? write.id : layerIdentity(write.row);
export const resolveInstruction = (rows: Rows | undefined, target: InstructionLayer) =>
  rows?.find(row => layerIdentity(row) === layerIdentity(target) && row.registration === target.registration);

/**
 * The instruction layers of one scope on one `ReadLifecycle` (Studio #678, the form of #676): the accepted layers stay
 * over a loss, a new instance of the same data directory and a refused read, unconfirmed until the live instance has
 * read them again; another data directory drops them before anything is asked. The checked walk is accepted only as a
 * whole. Nothing is written unless `confirmed`, and a changed write is done only when a walk started after it is.
 */
export class InstructionLayers {
  readonly write = signal<WriteState>({ kind: 'done' });
  private readonly life = signal<Lifecycle<Rows>>(initialLifecycle());
  readonly rows: ReadonlySignal<Rows | undefined> = computed(() => this.life.value.cut?.value);
  /** The last read's refusal; a read the connection ended is none. */
  readonly error: ReadonlySignal<OpError | undefined> = computed(() => this.life.value.failure?.error);
  readonly loading: ReadonlySignal<boolean> = computed(() => readActivity(this.life.value, () => false).loading);
  /** Write authority (decision 8084754240 point 2): a cut the live instance confirmed, with no refusal after it. */
  readonly confirmed: ReadonlySignal<boolean> = computed(() => {
    const life = this.life.value;
    return !!life.cut && !life.cut.unconfirmed && life.mode.readiness === 'ready' && !life.failure;
  });
  /** The shown data directory's lifetime: a move replaces it, and an open sheet and its text end with it. */
  readonly directory = signal(0);
  private readonly lifecycle = new ReadLifecycle<Rows>(life => this.publish(life));
  private readonly stopTransport: () => void;
  private demand?: InstructionDemand;
  /** The scope of the cut: the Thread, none for Core and Project. */
  private scope?: string;
  /** The instance whose walk the cut is; a write goes there and only while the cut is confirmed. */
  private instance?: string;
  private walks = 0;
  /** A changed write waits for a walk numbered from here. */
  private awaiting?: number;
  private operation?: object;

  constructor(private readonly ops: Pick<Operations, 'instructionLayers' | 'writeInstruction' | 'threadContext'>, private readonly budget: RetainedBudget,
    private readonly source: InstructionSource) {
    this.stopTransport = source.observePageTransport(event => batch(() => {
      // Another data directory: the cut, the write and every open sheet go before anything is asked (#668).
      if (event === 'owner-moved') { this.endWrite(); this.directory.value++; }
      this.lifecycle.dispatch(followTransport(event, this.demand && this.walk('reconcile'), { keep: true, unconfirmOnLoss: true }));
    }));
  }

  /** The page's demand; none when nobody looks: the read stops and the cut stays for the next look at the same scope. */
  observe(next?: InstructionDemand) {
    const previous = this.demand;
    this.demand = next;
    if (!next) { if (previous) this.lifecycle.dispatch({ type: 'cool' }); return; }
    if (this.lifecycle.state.mode.attachment === 'retired' || this.scope !== next.thread) {
      // Another scope is another list: it starts on its own first read, and a write for the old one is not watched.
      this.endWrite();
      this.scope = next.thread;
      this.lifecycle.dispatch({ type: 'demand', request: this.walk('reconcile'), newScope: true, available: this.source.readable() });
    } else if (!previous) this.lifecycle.dispatch({ type: 'demand', request: this.walk('reconcile'), warm: true });
    else if (previous.hint !== next.hint || previous.revision !== next.revision) this.lifecycle.dispatch({ type: 'demand', request: this.walk('hint') });
  }

  /** A Section's Retry after a refused read: the scope is read again. */
  retry() { this.lifecycle.dispatch({ type: 'demand', request: { ...this.walk('restart'), action: 'retry' } }); }

  dispose() { this.stopTransport(); this.endWrite(); this.lifecycle.dispatch({ type: 'retire' }); }

  private endWrite() {
    this.operation = undefined;
    this.awaiting = undefined;
    this.write.value = { kind: 'done' };
  }

  private publish(life: Lifecycle<Rows>) {
    batch(() => {
      this.life.value = life;
      const write = this.write.peek();
      // The walk after a changed write was refused: whether it landed is not known.
      if (write.kind === 'awaiting' && life.failure && !life.current) { this.awaiting = undefined; this.write.value = { kind: 'unavailable', target: write.target }; }
    });
  }

  private walk(intent: 'reconcile' | 'hint' | 'restart'): Request<Rows> {
    return { intent, execute: cancel => this.load(cancel) };
  }

  /** The whole checked walk is one read: it is accepted only when every page is in and checked. */
  private async load(cancel: Cancel): Promise<ReadResult<Rows>> {
    const number = ++this.walks;
    const thread = this.scope;
    const instance = this.source.instance();
    const rows: InstructionLayer[] = [];
    const seen = new Set<string>(), cursors = new Set<string>();
    let cursor: string | undefined;
    let bytes = retainedStringBytes(JSON.stringify([thread ?? null]));
    let temporaryBytes = 0;
    let evicted: (() => void) | undefined;
    const hold = this.budget.reserve(bytes, () => evicted ? evicted() : cancel.cancel());
    const capacity = { kind: 'failed', error: invalid('Instruction list exceeds retained capacity') } as const;
    if (!hold) return capacity;
    let unpin: (() => void) | undefined = hold.pin();
    let kept = false;
    try {
      do {
        const result = await this.ops.instructionLayers(thread === undefined ? undefined : this.ops.threadContext(thread), cursor, { selectedInstance: instance, cancel });
        if (cancel.cancelled) return { kind: 'cancelled' };
        // A read the connection ended is no result: the cut stays and the transport's next ready asks again (#668).
        if (!result.ok) return readFailed(result.error) ? { kind: 'failed', error: result.error } : { kind: 'cancelled' };
        for (const row of result.value.rows) {
          const identity = layerIdentity(row);
          if (seen.has(identity)) return { kind: 'failed', error: invalid('Duplicated instruction layer') };
          bytes += retainedStringBytes(JSON.stringify(row));
          temporaryBytes += retainedStringBytes(identity);
          seen.add(identity);
        }
        cursor = result.value.next;
        if (cursor && (cursors.has(cursor) || !result.value.rows.length)) return { kind: 'failed', error: invalid('Non-advancing instruction layer page') };
        if (cursor) { temporaryBytes += retainedStringBytes(cursor); cursors.add(cursor); }
        if (!hold.resize(bytes + temporaryBytes)) return capacity;
        rows.push(...result.value.rows);
      } while (cursor);
      if (!hold.resize(bytes)) return capacity;
      kept = true;
      // The cut holds its bytes while shown; cooled, the budget may evict it and the next look reads it again.
      const lease = { close: () => { unpin?.(); hold.release(); },
        cool: (gone: () => void) => { evicted = gone; unpin?.(); unpin = undefined; },
        warm: () => { evicted = undefined; unpin ??= hold.pin(); } };
      return { kind: 'accepted', value: rows, depth: 1, complete: true, leases: [lease], replace: 'all',
        discard: () => lease.close(),
        commit: () => {
          this.instance = instance;
          const write = this.write.peek();
          if (write.kind === 'awaiting' && this.awaiting !== undefined && number >= this.awaiting) { this.awaiting = undefined; this.write.value = { kind: 'done' }; }
        } };
    } finally { if (!kept) { unpin?.(); hold.release(); } }
  }

  submit(change: LayerWrite): boolean {
    const thread = this.scope, instance = this.instance;
    if (!this.demand || !this.confirmed.peek() || !instance || this.operation) return false;
    if (['writing', 'awaiting'].includes(this.write.peek().kind)) return false;
    if (change.kind !== 'add') {
      const row = resolveInstruction(this.rows.peek(), change.row);
      if (!row) return false;
      change = { ...change, row };
    }
    if (thread ? change.kind !== 'toggle' || change.row.thread !== thread
      : change.kind !== 'add' && (change.row.thread || (change.kind !== 'toggle' && change.row.readOnly))) return false;
    const operation = this.operation = {};
    this.write.value = { kind: 'writing', target: target(change) };
    // Sent only while the cut it was pressed on is still the live instance's confirmed cut.
    void this.ops.writeInstruction(change, { selectedInstance: instance, canSend: () => this.operation === operation && this.confirmed.peek()
      && this.instance === instance && (change.kind === 'add' || !!resolveInstruction(this.rows.peek(), change.row)), onSent() {} }).then(result => {
      if (this.operation !== operation) return;
      this.operation = undefined;
      const write = this.write.peek();
      if (write.kind !== 'writing') return;
      const receipt = !result.ok ? result.error : result.value.outcome === 'changed' || result.value.outcome === 'unchanged'
        ? result.value.outcome : invalid('Invalid instruction write outcome');
      if (receipt !== 'changed') {
        this.write.value = receipt === 'unchanged' ? { kind: 'done' } : { kind: 'failed', target: write.target, error: receipt };
        return;
      }
      // The write-readback barrier: the read in flight began before the write; only a walk started now settles it.
      this.awaiting = this.walks + 1;
      this.write.value = { kind: 'awaiting', target: write.target };
      this.lifecycle.dispatch({ type: 'demand', request: this.walk('reconcile'), replace: true });
    });
    return true;
  }
}
