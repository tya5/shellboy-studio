import { signal } from '@preact/signals-core';
import { Cancel, layerIdentity, type InstructionLayer, type LayerWrite, type OpError, type Operations } from '../../data/src';

type Cut = { readonly rows?: readonly InstructionLayer[]; readonly loading: boolean; readonly error?: OpError };
type Demand = { instance: string; thread?: string; generation: string; hint: number };
type Pending = { change: LayerWrite; hint: number; settled: boolean };
const invalid = (message: string): OpError => ({ kind: 'invalid_response', message });
const target = (write: LayerWrite) => write.kind === 'add' ? write.id : layerIdentity(write.row);

/** Owner hints replace a whole ordered cut; receipts never supply the list. */
export class InstructionLayers {
  readonly cut = signal<Cut>({ loading: false });
  readonly pending = signal<Pending>();
  readonly failure = signal<{ target: string; error: OpError }>();
  private demand?: Demand;
  private flight?: Cancel;
  constructor(private readonly ops: Pick<Operations, 'instructionLayers' | 'writeInstruction'>) {}

  observe(next?: Demand) {
    const old = this.demand;
    if (old?.instance === next?.instance && old?.thread === next?.thread && old?.generation === next?.generation) return;
    this.demand = next;
    this.flight?.cancel();
    const sameScope = old?.instance === next?.instance && old?.thread === next?.thread;
    if (!sameScope) { this.pending.value = undefined; this.failure.value = undefined; }
    this.cut.value = { ...(sameScope ? this.cut.peek() : {}), loading: !!next };
    if (next) void this.load(next);
  }

  private async load(demand: Demand) {
    const cancel = this.flight = new Cancel();
    const rows: InstructionLayer[] = [];
    const seen = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let bytes = 0;
    const utf8 = new TextEncoder();
    const refuse = (error: OpError) => { this.cut.value = { ...this.cut.peek(), loading: false, error }; };
    do {
      const result = await this.ops.instructionLayers(demand.thread, cursor, { selectedInstance: demand.instance, cancel });
      if (cancel.cancelled || this.demand !== demand) return;
      if (!result.ok) { refuse(result.error); return; }
      for (const row of result.value.rows) {
        const key = layerIdentity(row);
        if (seen.has(key)) { refuse(invalid('Duplicated instruction layer')); return; }
        bytes += utf8.encode(JSON.stringify(row)).byteLength;
        if (rows.length === 2048 || bytes > 8 * 1024 * 1024) { refuse(invalid('Instruction list exceeds the Studio display budget')); return; }
        seen.add(key);
        rows.push(row);
      }
      cursor = result.value.next;
      if (cursor && (cursors.has(cursor) || !result.value.rows.length)) { refuse(invalid('Non-advancing instruction layer page')); return; }
      if (cursor) cursors.add(cursor);
    } while (cursor);
    this.cut.value = { loading: false, rows };
    this.finish();
  }

  private finish() {
    const pending = this.pending.peek();
    if (!pending?.settled || this.cut.peek().loading || this.cut.peek().error || pending.hint === this.demand?.hint) return;
    const rows = this.cut.peek().rows;
    if (!rows) return;
    const write = pending.change;
    const row = rows.find(row => write.kind === 'add' ? row.id === write.id && row.owner === 'user' : layerIdentity(row) === layerIdentity(write.row));
    const confirmed = write.kind === 'remove' ? !row || row.registration !== write.row.registration
      : write.kind === 'toggle' ? row?.enabled === write.enabled
      : row && JSON.stringify(row.source) === JSON.stringify(write.source);
    this.pending.value = undefined;
    if (!confirmed) this.failure.value = { target: target(write), error: invalid('Instruction change was not confirmed by Core') };
  }

  submit(change: LayerWrite, selectedInstance: string): boolean {
    const demand = this.demand;
    const cut = this.cut.peek();
    if (!demand || demand.instance !== selectedInstance || !cut.rows || cut.loading || cut.error || this.pending.peek()) return false;
    if (change.kind !== 'add' && !cut.rows.includes(change.row)) return false;
    if (demand.thread ? change.kind !== 'toggle' || change.row.thread !== demand.thread
      : change.kind !== 'add' && (change.row.thread || (change.kind !== 'toggle' && change.row.readOnly))) return false;
    const pending: Pending = { change, hint: demand.hint, settled: false };
    this.failure.value = undefined;
    this.pending.value = pending;
    void this.ops.writeInstruction(change, { selectedInstance, canSend: () => this.pending.peek() === pending && this.demand === demand, onSent() {} }).then(result => {
      if (this.pending.peek() !== pending) return;
      if (!result.ok || (change.kind === 'remove' && result.value.removed !== true)) {
        this.failure.value = { target: target(change), error: result.ok ? invalid('Instruction was not removed') : result.error };
        this.pending.value = undefined;
      } else {
        this.pending.value = { ...pending, settled: true };
        this.finish();
      }
    });
    return true;
  }
}
