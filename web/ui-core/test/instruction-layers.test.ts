import { expect, it, vi } from 'vitest';
import { readLayerPage, type InstructionLayer, type LayerPage, type Outcome } from '../../data/src';
import { signalArrival } from '../../test-support/signal-arrival';
import { InstructionLayers } from '../src/instruction-layers';

it('publishes in Core order with exact scoped status, not an invented Off for an older owner', () => {
  const global = { id: 'b', owner: 'user', scope: 'global', thread_id: null, read_only: false, enabled: true, applied: false, source: { kind: 'text', text: 'Global' } };
  const project = { ...global, id: 'agents', scope: 'thread', thread_id: 't', read_only: true, enabled: false, applied: true, source: { kind: 'file', path: '/work/AGENTS.md' } };
  const ordered = readLayerPage({ items: [global, project] }, 't');
  expect(ordered?.rows.map(row => [row.id, row.enabled, row.applied])).toEqual([['b', true, false], ['agents', false, true]]);
  expect(readLayerPage({ items: [{ ...project, applied: undefined }] }, 't')).toBeUndefined();
  expect(readLayerPage({ items: [project] }, 'other')).toBeUndefined();
});

it('holds the owner toggle after its receipt until a hint publishes accepted rows', async () => {
  const row: InstructionLayer = { id: 'lead', owner: 'user', thread: 't', source: { kind: 'text', text: 'Lead' }, readOnly: false, launch: false, enabled: true, applied: true };
  let publish!: (value: Outcome<LayerPage>) => void;
  let receipt!: (value: Outcome<Record<string, unknown>>) => void;
  const read = vi.fn(() => new Promise<Outcome<LayerPage>>(resolve => { publish = resolve; }));
  const write = vi.fn(() => new Promise<Outcome<Record<string, unknown>>>(resolve => { receipt = resolve; }));
  const layers = new InstructionLayers({ instructionLayers: read, writeInstruction: write });
  layers.observe({ instance: 'owner-a', thread: 't', generation: 'a', hint: 1 });
  const initial = signalArrival(() => layers.cut.value.rows);
  publish({ ok: true, value: { rows: [row] } });
  await initial.promise;
  const change = { kind: 'toggle', row, enabled: false } as const;
  expect(layers.submit(change, 'owner-b')).toBe(false);
  expect(layers.submit(change, 'owner-a')).toBe(true);
  const settled = signalArrival(() => layers.pending.value?.settled || undefined);
  receipt({ ok: true, value: { layer: { enabled: false } } });
  await settled.promise;
  expect(read).toHaveBeenCalledTimes(1);
  expect(layers.cut.value.rows?.[0]?.enabled).toBe(true);
  const accepted = signalArrival(() => !layers.pending.value ? layers.cut.value.rows : undefined);
  layers.observe({ instance: 'owner-a', thread: 't', generation: 'b', hint: 2 });
  publish({ ok: true, value: { rows: [{ ...row, enabled: false }] } });
  expect((await accepted.promise)[0]).toMatchObject({ enabled: false, applied: true });
});
