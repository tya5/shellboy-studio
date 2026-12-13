import { expect, it } from 'vitest';
import { readLayerPage, type InstructionLayer, type OpError } from '../../data/src';
import { initialInstructionState, resolveInstruction, transitionInstructionLayers } from '../src/instruction-layers';

it('publishes in Core order with exact scoped status, not an invented Off for an older owner', () => {
  const global = { id: 'b', owner: 'user', scope: 'global', thread_id: null, read_only: false, enabled: true, applied: false, source: { kind: 'text', text: 'Global' } };
  const project = { ...global, id: 'agents', scope: 'thread', thread_id: 't', read_only: true, enabled: false, applied: true, source: { kind: 'file', path: '/work/AGENTS.md' } };
  const ordered = readLayerPage({ items: [global, project] }, 't');
  expect(ordered?.rows.map(row => [row.id, row.enabled, row.applied])).toEqual([['b', true, false], ['agents', false, true]]);
  expect(readLayerPage({ items: [{ ...project, applied: undefined }] }, 't')).toBeUndefined();
  expect(readLayerPage({ items: [project] }, 'other')).toBeUndefined();
});

const row: InstructionLayer = { id: 'lead', owner: 'user', thread: 't', registration: 'original', source: { kind: 'text', text: 'Lead' }, readOnly: false, launch: false, enabled: true, applied: true };
const demand = { instance: 'owner', thread: 't', hint: 1 };
const accepted = { rows: [{ ...row, enabled: false }] };
const refusal: OpError = { kind: 'invalid_response', message: 'Core refused' };
const step = transitionInstructionLayers;
const initial = () => {
  const first = step(initialInstructionState, { type: 'demand', demand });
  const { state } = step(first.state, { type: 'publication', read: first.read!, result: { rows: [row] } });
  return step(state, { type: 'submit', target: 'lead' }).state;
};

it('starts a read on changed and accepts only the walk covering the latest demand', () => {
  const beforeReceipt = step(initial(), { type: 'demand', demand: { ...demand, hint: 2 } });
  const changed = step(beforeReceipt.state, { type: 'receipt', result: 'changed' });
  expect(changed.read?.demand).toEqual({ ...demand, hint: 2 });
  const stale = step(changed.state, { type: 'publication', read: beforeReceipt.read!, result: { rows: [row] } });
  expect(stale.state).toBe(changed.state);
  const hint = step(stale.state, { type: 'demand', demand: { ...demand, hint: 3 } });
  expect(hint.read?.demand.hint).toBe(3);
  const revision = step(hint.state, { type: 'demand', demand: { ...demand, hint: 3, revision: 1 } });
  expect(revision.read?.demand.revision).toBe(1);
  for (const read of [changed.read!, hint.read!]) {
    expect(step(revision.state, { type: 'publication', read, result: accepted }).state).toBe(revision.state);
  }
  expect(revision.state.publication).toEqual({ hint: 1, rows: [row] });
  const current = step(revision.state, { type: 'publication', read: revision.read!, result: accepted });
  expect(current.state.publication).toEqual({ hint: 3, revision: 1, ...accepted });
  expect(current.state.write).toEqual({ kind: 'done' });
  expect(step(revision.state, { type: 'publication', read: revision.read!, result: { error: refusal } }).state.write)
    .toEqual({ kind: 'unavailable', target: 'lead' });
});

it('unchanged and refused receipts schedule no reads and do not replace the accepted rows', () => {
  const writing = initial();
  const unchanged = step(writing, { type: 'receipt', result: 'unchanged' });
  expect(unchanged.read).toBeUndefined();
  expect(unchanged.state.publication).toBe(writing.publication);
  expect(unchanged.state.write).toEqual({ kind: 'done' });
  const refused = step(writing, { type: 'receipt', result: refusal });
  expect(refused.read).toBeUndefined();
  expect(refused.state.publication).toBe(writing.publication);
  expect(refused.state.write).toEqual({ kind: 'failed', target: 'lead', error: refusal });
});

it('resolves a new publication by identity and registration, not object identity', () => {
  expect(resolveInstruction(accepted.rows, row)).toBe(accepted.rows[0]);
  expect(resolveInstruction([{ ...row, registration: 'replacement' }], row)).toBeUndefined();
});
