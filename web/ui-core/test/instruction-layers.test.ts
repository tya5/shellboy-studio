import { expect, it } from 'vitest';
import { readLayerPage, type InstructionLayer, type OpError } from '../../data/src';
import { resolveInstruction, settleInstruction, type WriteState } from '../src/instruction-layers';

it('publishes in Core order with exact scoped status, not an invented Off for an older owner', () => {
  const global = { id: 'b', owner: 'user', scope: 'global', thread_id: null, read_only: false, enabled: true, applied: false, source: { kind: 'text', text: 'Global' } };
  const project = { ...global, id: 'agents', scope: 'thread', thread_id: 't', read_only: true, enabled: false, applied: true, source: { kind: 'file', path: '/work/AGENTS.md' } };
  const ordered = readLayerPage({ items: [global, project] }, 't');
  expect(ordered?.rows.map(row => [row.id, row.enabled, row.applied])).toEqual([['b', true, false], ['agents', false, true]]);
  expect(readLayerPage({ items: [{ ...project, applied: undefined }] }, 't')).toBeUndefined();
  expect(readLayerPage({ items: [project] }, 'other')).toBeUndefined();
});

const row: InstructionLayer = { id: 'lead', owner: 'user', thread: 't', registration: 'original', source: { kind: 'text', text: 'Lead' }, readOnly: false, launch: false, enabled: true, applied: true };
const writing: WriteState = { kind: 'writing', target: 'lead', hint: 1, change: { kind: 'toggle', row, enabled: false } };
const accepted = { hint: 2, rows: [{ ...row, enabled: false }] };
const refusal: OpError = { kind: 'invalid_response', message: 'Core refused' };

it('settles changed writes only on a qualifying publication, in either arrival order', () => {
  const waiting = settleInstruction(writing, { hint: 1, rows: [row] }, 'changed');
  expect(waiting.kind).toBe('awaiting');
  expect(settleInstruction(waiting, { hint: 2, rows: [row] }).kind).toBe('awaiting');
  expect(settleInstruction(waiting, accepted).kind).toBe('done');
  expect(settleInstruction(writing, accepted).kind).toBe('writing');
  expect(settleInstruction(writing, accepted, 'changed').kind).toBe('done');
  expect(settleInstruction(waiting, { hint: 2, error: refusal })).toEqual({ kind: 'unavailable', target: 'lead' });
});

it('accepts unchanged without any hint and retains the reason for a failed write', () => {
  expect(settleInstruction(writing, undefined, 'unchanged')).toEqual({ kind: 'done' });
  expect(settleInstruction(writing, undefined, refusal)).toEqual({ kind: 'failed', target: 'lead', error: refusal });
});

it('resolves a new publication by identity and registration, not object identity', () => {
  expect(resolveInstruction(accepted.rows, row)).toBe(accepted.rows[0]);
  expect(resolveInstruction([{ ...row, registration: 'replacement' }], row)).toBeUndefined();
});
