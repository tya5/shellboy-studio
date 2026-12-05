import { batch, signal } from '@preact/signals-core';
import { Cancel, layerIdentity, type InstructionLayer, type LayerWrite, type OpError, type Operations } from '../../data/src';
import { RetainedMap, retainedStringBytes, type RetainedBudget } from '../../data/src/retained-budget';

type Demand = { instance: string; thread?: string; turn?: unknown; hint: number };
type Publication = { hint: number; turn?: unknown } & ({ rows: readonly InstructionLayer[] } | { error: OpError });
type Receipt = 'changed' | 'unchanged';
export type WriteState = { kind: 'writing' | 'awaiting'; target: string; hint: number; change: LayerWrite } | { kind: 'done' }
  | { kind: 'failed'; target: string; error: OpError } | { kind: 'unavailable'; target: string };
const invalid = (message: string): OpError => ({ kind: 'invalid_response', message });
const target = (write: LayerWrite) => write.kind === 'add' ? write.id : layerIdentity(write.row);
const keyOf = (demand: Demand) => JSON.stringify([demand.instance, demand.thread ?? null]);
const sameGeneration = (a: { hint: number; turn?: unknown } | undefined, b: Demand) => a?.hint === b.hint && a.turn === b.turn;
export const resolveInstruction = (rows: readonly InstructionLayer[] | undefined, target: InstructionLayer) =>
  rows?.find(row => layerIdentity(row) === layerIdentity(target) && row.registration === target.registration);

/** Only a publication after the submission hint can confirm a changed receipt. */
export function settleInstruction(state: WriteState, publication?: Publication, receipt?: Receipt | OpError): WriteState {
  if (state.kind !== 'writing' && state.kind !== 'awaiting') return state;
  if (receipt === 'unchanged') return { kind: 'done' };
  if (receipt && receipt !== 'changed') return { kind: 'failed', target: state.target, error: receipt };
  if (state.kind === 'writing' && receipt !== 'changed') return state;
  if (!publication || publication.hint === state.hint) return { ...state, kind: 'awaiting' };
  if ('error' in publication) return { kind: 'unavailable', target: state.target };
  const change = state.change;
  const row = change.kind === 'add' ? publication.rows.find(row => !row.thread && row.owner === 'user' && row.id === change.id)
    : resolveInstruction(publication.rows, change.row);
  const confirmed = change.kind === 'remove' ? !row : change.kind === 'toggle' ? row?.enabled === change.enabled
    : !!row && JSON.stringify(row.source) === JSON.stringify(change.source);
  return confirmed ? { kind: 'done' } : { ...state, kind: 'awaiting' };
}

/** Demand owns I/O; the shared budget owns displayed cuts and cold retention. */
export class InstructionLayers {
  readonly write = signal<WriteState>({ kind: 'done' });
  readonly publication = signal<Publication>();
  readonly loading = signal(false);
  private readonly retained: RetainedMap<string, Extract<Publication, { rows: unknown }>>;
  private demand?: Demand;
  private flight?: Cancel;
  private release?: () => void;
  private operation?: object;
  constructor(private readonly ops: Pick<Operations, 'instructionLayers' | 'writeInstruction'>, private readonly budget: RetainedBudget) {
    this.retained = new RetainedMap(budget, undefined, true);
  }

  rows(instance: string | undefined, thread?: string) {
    return instance ? this.retained.get(keyOf({ instance, thread, hint: 0 }))?.rows : undefined;
  }

  observe(next?: Demand) {
    const previous = this.demand;
    const key = next && keyOf(next);
    const sameScope = !!key && !!previous && key === keyOf(previous);
    if (sameScope && next && sameGeneration(previous, next)) return;
    this.demand = next;
    this.flight?.cancel();
    if (!sameScope) {
      this.release?.();
      this.release = key ? this.retained.pin(key) : undefined;
      this.operation = undefined;
      this.write.value = { kind: 'done' };
      this.publication.value = key ? this.retained.peek(key) : undefined;
    }
    const cached = key && this.retained.peek(key);
    this.loading.value = !!next && (!cached || !sameGeneration(cached, next));
    if (next && key && this.loading.peek()) void this.load(next, key);
  }

  dispose() { this.observe(); this.retained.clear(); }

  private async load(demand: Demand, key: string) {
    const cancel = this.flight = new Cancel();
    const rows: InstructionLayer[] = [];
    const seen = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let bytes = retainedStringBytes(key);
    const staging = this.budget.reserve(bytes, () => cancel.cancel());
    const publish = (result: { rows: readonly InstructionLayer[] } | { error: OpError }) => batch(() => {
      staging?.release();
      const publication = { hint: demand.hint, turn: demand.turn, ...result };
      if ('rows' in publication && !this.retained.set(key, publication, bytes)) {
        this.publication.value = { hint: demand.hint, turn: demand.turn, error: invalid('Instruction list exceeds retained capacity') };
      } else this.publication.value = publication;
      this.loading.value = false;
      this.write.value = settleInstruction(this.write.peek(), this.publication.peek());
    });
    const capacity = () => publish({ error: invalid('Instruction list exceeds retained capacity') });
    if (!staging) { capacity(); return; }
    const unpin = staging.pin();
    try {
      do {
        const result = await this.ops.instructionLayers(demand.thread, cursor, { selectedInstance: demand.instance, cancel });
        if (cancel.cancelled || this.demand !== demand) return;
        if (!result.ok) { publish({ error: result.error }); return; }
        for (const row of result.value.rows) {
          const identity = layerIdentity(row);
          if (seen.has(identity)) { publish({ error: invalid('Duplicated instruction layer') }); return; }
          bytes += retainedStringBytes(identity) + retainedStringBytes(JSON.stringify(row));
          seen.add(identity);
        }
        cursor = result.value.next;
        if (cursor && (cursors.has(cursor) || !result.value.rows.length)) {
          publish({ error: invalid('Non-advancing instruction layer page') }); return;
        }
        if (cursor) { bytes += retainedStringBytes(cursor); cursors.add(cursor); }
        if (!staging.resize(bytes)) { capacity(); return; }
        rows.push(...result.value.rows);
      } while (cursor);
      publish({ rows });
    } finally { unpin(); staging.release(); }
  }

  submit(change: LayerWrite, selectedInstance: string): boolean {
    const demand = this.demand;
    const publication = this.publication.peek();
    if (!demand || demand.instance !== selectedInstance || !publication || !('rows' in publication) || this.loading.peek() || this.operation) return false;
    if (['writing', 'awaiting'].includes(this.write.peek().kind)) return false;
    if (change.kind !== 'add') {
      const row = resolveInstruction(publication.rows, change.row);
      if (!row) return false;
      change = { ...change, row };
    }
    if (demand.thread ? change.kind !== 'toggle' || change.row.thread !== demand.thread
      : change.kind !== 'add' && (change.row.thread || (change.kind !== 'toggle' && change.row.readOnly))) return false;
    const operation = this.operation = {};
    this.write.value = { kind: 'writing', target: target(change), hint: demand.hint, change };
    void this.ops.writeInstruction(change, { selectedInstance, canSend: () => {
      const accepted = this.publication.peek();
      return this.operation === operation && !!accepted && 'rows' in accepted &&
        (change.kind === 'add' || !!resolveInstruction(accepted.rows, change.row));
    }, onSent() {} }).then(result => {
      if (this.operation !== operation) return;
      this.operation = undefined;
      const receipt = !result.ok ? result.error : result.value.outcome === 'changed' || result.value.outcome === 'unchanged'
        ? result.value.outcome : invalid('Invalid instruction write outcome');
      this.write.value = settleInstruction(this.write.peek(), this.publication.peek(), receipt);
    });
    return true;
  }
}
