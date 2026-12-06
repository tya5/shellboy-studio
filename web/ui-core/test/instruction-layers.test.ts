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
const writing: WriteState = { kind: 'writing', target: 'lead' };
const accepted = { hint: 2, rows: [{ ...row, enabled: false }] };
const refusal: OpError = { kind: 'invalid_response', message: 'Core refused' };

it('settles changed writes only from the dedicated post-receipt read', () => {
  const unrelated = { kind: 'publication', afterWrite: false, accepted: true } as const;
  const receipt = { kind: 'receipt', result: 'changed' } as const;
  const waiting = settleInstruction(writing, receipt);
  expect(waiting.kind).toBe('awaiting');
  expect(settleInstruction(settleInstruction(writing, unrelated), receipt)).toEqual(waiting);
  expect(settleInstruction(waiting, unrelated)).toEqual(waiting);
  expect(settleInstruction(waiting, { kind: 'publication', afterWrite: true, accepted: true })).toEqual({ kind: 'done' });
  expect(settleInstruction(waiting, { kind: 'publication', afterWrite: true, accepted: false })).toEqual({ kind: 'unavailable', target: 'lead' });
});

it('accepts unchanged without any read and retains the reason for a failed write', () => {
  expect(settleInstruction(writing, { kind: 'receipt', result: 'unchanged' })).toEqual({ kind: 'done' });
  expect(settleInstruction(writing, { kind: 'receipt', result: refusal })).toEqual({ kind: 'failed', target: 'lead', error: refusal });
});

it('resolves a new publication by identity and registration, not object identity', () => {
  expect(resolveInstruction(accepted.rows, row)).toBe(accepted.rows[0]);
  expect(resolveInstruction([{ ...row, registration: 'replacement' }], row)).toBeUndefined();
});
