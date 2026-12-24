import { batch, signal } from '@preact/signals-core';
import { Cancel, layerIdentity, type InstructionLayer, type LayerWrite, type OpError, type Operations } from '../../data/src';
import { RetainedMap, retainedStringBytes, type RetainedBudget } from '../../data/src/retained-budget';

/** `dataDir` scopes the shown rows; `instance` is the Core instance a read went to and a write goes to. */
type Demand = { instance: string; dataDir: string; thread?: string; revision?: number; hint: number };
/** `instance`: the instance that answered; rows of another instance of the same data directory stay shown, unconfirmed, until this one answers (Studio #603). */
type Publication = { hint: number; revision?: number; instance: string } & ({ rows: readonly InstructionLayer[] } | { error: OpError });
type Receipt = 'changed' | 'unchanged';
export type WriteState = { kind: 'writing' | 'awaiting'; target: string } | { kind: 'done' }
  | { kind: 'failed'; target: string; error: OpError } | { kind: 'unavailable'; target: string };
const invalid = (message: string): OpError => ({ kind: 'invalid_response', message });
const target = (write: LayerWrite) => write.kind === 'add' ? write.id : layerIdentity(write.row);
const keyOf = (demand: Pick<Demand, 'dataDir' | 'thread'>) => JSON.stringify([demand.dataDir, demand.thread ?? null]);
const sameGeneration = (a: { hint: number; revision?: number; instance: string } | undefined, b: Demand) => a?.hint === b.hint && a.revision === b.revision && a.instance === b.instance;
export const resolveInstruction = (rows: readonly InstructionLayer[] | undefined, target: InstructionLayer) =>
  rows?.find(row => layerIdentity(row) === layerIdentity(target) && row.registration === target.registration);

type Read = { demand: Demand };
type State = { demand?: Demand; read?: Read; publication?: Publication; write: WriteState };
type Event = { type: 'demand'; demand?: Demand; cached?: Publication }
  | { type: 'submit'; target: string }
  | { type: 'receipt'; result: Receipt | OpError }
  | { type: 'publication'; read: Read; result: { rows: readonly InstructionLayer[] } | { error: OpError } }
  | { type: 'retry' };
export const initialInstructionState: State = { write: { kind: 'done' } };

/** One current walk; only its accepted publication can settle an awaiting write. */
export function transitionInstructionLayers(state: State, event: Event): { state: State; read?: Read } {
  const start = (next: State, demand: Demand) => {
    const read = { demand };
    return { state: { ...next, read }, read };
  };
  switch (event.type) {
    case 'demand': {
      const demand = event.demand;
      if (!demand) return { state: initialInstructionState };
      const sameScope = !!state.demand && keyOf(state.demand) === keyOf(demand);
      if (sameScope && sameGeneration(state.demand, demand)) return { state };
      const next = { ...(sameScope ? state : initialInstructionState), demand, read: undefined,
        publication: sameScope ? state.publication : event.cached };
      return !sameScope && sameGeneration(event.cached, demand) ? { state: next } : start(next, demand);
    }
    case 'retry':
      // The Section's Retry after a failed read: the current demand reads again, unless a read is running (#603).
      return state.demand && !state.read ? start(state, state.demand) : { state };
    case 'submit':
      return { state: { ...state, write: { kind: 'writing', target: event.target } } };
    case 'receipt': {
      const { write, demand } = state;
      if (write.kind !== 'writing' || !demand) return { state };
      if (event.result === 'changed') return start({ ...state, write: { ...write, kind: 'awaiting' } }, demand);
      return { state: { ...state, write: event.result === 'unchanged' ? { kind: 'done' }
        : { kind: 'failed', target: write.target, error: event.result } } };
    }
    case 'publication': {
      if (state.read !== event.read) return { state };
      const { hint, revision } = event.read.demand;
      const { write } = state;
      return { state: { ...state, read: undefined, publication: { hint, revision, instance: event.read.demand.instance, ...event.result },
        write: write.kind !== 'awaiting' ? write : 'error' in event.result ? { kind: 'unavailable', target: write.target } : { kind: 'done' } } };
    }
  }
}

/** Demand owns I/O; the shared budget owns displayed cuts and cold retention. */
export class InstructionLayers {
  readonly write = signal<WriteState>({ kind: 'done' });
  readonly publication = signal<Publication>();
  private readonly demand = signal<Demand>();
  private readonly retained: RetainedMap<string, Extract<Publication, { rows: unknown }>>;
  private state = initialInstructionState;
  private flight?: Cancel;
  private release?: () => void;
  private operation?: object;
  constructor(private readonly ops: Pick<Operations, 'instructionLayers' | 'writeInstruction' | 'threadContext'>, private readonly budget: RetainedBudget) {
    this.retained = new RetainedMap(budget, undefined, true);
  }

  /**
   * The last accepted rows of this data directory. `unconfirmed`: another instance of it answered them, and the
   * instance now read has not yet; they are shown, not acted on (#603).
   */
  shown(dataDir: string | undefined, thread?: string) {
    const shown = dataDir ? this.retained.get(keyOf({ dataDir, thread })) : undefined;
    const demand = this.demand.value;
    return shown && { rows: shown.rows, unconfirmed: !!demand && demand.instance !== shown.instance };
  }

  /** Reads the current demand again after a failed read. */
  retry() { this.advance({ type: 'retry' }); }

  observe(next?: Demand) {
    const previous = this.state.demand;
    const key = next && keyOf(next);
    if ((previous && keyOf(previous)) !== key) {
      const release = this.release;
      this.release = key ? this.retained.pin(key) : undefined;
      release?.();
      this.operation = undefined;
    }
    this.advance({ type: 'demand', demand: next, cached: key ? this.retained.peek(key) : undefined });
  }

  dispose() { this.observe(); this.retained.clear(); }

  private advance(event: Event) {
    const previous = this.state;
    const { state, read } = transitionInstructionLayers(previous, event);
    if (state === previous) return;
    this.state = state;
    if (previous.read !== state.read) this.flight?.cancel();
    batch(() => {
      this.write.value = state.write;
      this.publication.value = state.publication;
      this.demand.value = state.demand;
      if (read) void this.load(read);
    });
  }

  private async load(read: Read) {
    const { demand } = read;
    const key = keyOf(demand);
    const cancel = this.flight = new Cancel();
    const rows: InstructionLayer[] = [];
    const seen = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let bytes = retainedStringBytes(key);
    let temporaryBytes = 0;
    const staging = this.budget.reserve(bytes, () => cancel.cancel());
    const publish = (result: { rows: readonly InstructionLayer[] } | { error: OpError }) => batch(() => {
      if (this.state.read !== read) return;
      staging?.release();
      if ('rows' in result && !this.retained.set(key, { hint: demand.hint, revision: demand.revision, instance: demand.instance, ...result }, bytes)) {
        result = { error: invalid('Instruction list exceeds retained capacity') };
      }
      this.advance({ type: 'publication', read, result });
    });
    const capacity = () => publish({ error: invalid('Instruction list exceeds retained capacity') });
    if (!staging) { capacity(); return; }
    const unpin = staging.pin();
    const releaseOnCancel = cancel.add(() => staging.release());
    try {
      do {
        const result = await this.ops.instructionLayers(demand.thread === undefined ? undefined : this.ops.threadContext(demand.thread), cursor, { selectedInstance: demand.instance, cancel });
        if (cancel.cancelled) return;
        if (!result.ok) { publish({ error: result.error }); return; }
        for (const row of result.value.rows) {
          const identity = layerIdentity(row);
          if (seen.has(identity)) { publish({ error: invalid('Duplicated instruction layer') }); return; }
          bytes += retainedStringBytes(JSON.stringify(row));
          temporaryBytes += retainedStringBytes(identity);
          seen.add(identity);
        }
        cursor = result.value.next;
        if (cursor && (cursors.has(cursor) || !result.value.rows.length)) {
          publish({ error: invalid('Non-advancing instruction layer page') }); return;
        }
        if (cursor) { temporaryBytes += retainedStringBytes(cursor); cursors.add(cursor); }
        if (!staging.resize(bytes + temporaryBytes)) { capacity(); return; }
        rows.push(...result.value.rows);
      } while (cursor);
      publish({ rows });
    } finally { releaseOnCancel(); unpin(); staging.release(); }
  }

  submit(change: LayerWrite, selectedInstance: string): boolean {
    const demand = this.state.demand;
    const publication = this.publication.peek();
    if (!demand || demand.instance !== selectedInstance || !publication || publication.instance !== selectedInstance || !('rows' in publication) || this.operation) return false;
    if (['writing', 'awaiting'].includes(this.write.peek().kind)) return false;
    if (change.kind !== 'add') {
      const row = resolveInstruction(publication.rows, change.row);
      if (!row) return false;
      change = { ...change, row };
    }
    if (demand.thread ? change.kind !== 'toggle' || change.row.thread !== demand.thread
      : change.kind !== 'add' && (change.row.thread || (change.kind !== 'toggle' && change.row.readOnly))) return false;
    const operation = this.operation = {};
    this.advance({ type: 'submit', target: target(change) });
    void this.ops.writeInstruction(change, { selectedInstance, canSend: () => {
      const accepted = this.publication.peek();
      return this.operation === operation && !!accepted && accepted.instance === selectedInstance && 'rows' in accepted &&
        (change.kind === 'add' || !!resolveInstruction(accepted.rows, change.row));
    }, onSent() {} }).then(result => {
      if (this.operation !== operation) return;
      this.operation = undefined;
      const receipt = !result.ok ? result.error : result.value.outcome === 'changed' || result.value.outcome === 'unchanged'
        ? result.value.outcome : invalid('Invalid instruction write outcome');
      this.advance({ type: 'receipt', result: receipt });
    });
    return true;
  }
}
