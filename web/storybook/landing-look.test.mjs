import assert from 'node:assert/strict';
import test from 'node:test';
import { decide } from './landing-look.mjs';

const base = 'a'.repeat(40), tip = 'b'.repeat(40);
const clean = { before: base, after: tip, catalogues: [tip, tip], capturesPerSide: [4, 4], differences: [] };
const changed = { ...clean, differences: [{ id: 'component--state', changedPixels: 12, blocking: true, geometry: [] }] };

test('passes a clean comparison without an exemption', () => {
  assert.deepEqual(decide(clean, base, tip, '506', ''), { differences: 0, approvals: [] });
});

test('requires a reason for every Issue because a batch comparison cannot attribute changes', () => {
  assert.throws(() => decide(changed, base, tip, '506,507', '506 approved'), /#507/);
  assert.deepEqual(decide(changed, base, tip, '506,507', '506 approved\n507 intentional').approvals,
    [{ issue: '506', reason: 'approved' }, { issue: '507', reason: 'intentional' }]);
});

test('rejects ambiguous approval records and comparisons from another cut', () => {
  assert.throws(() => decide(changed, base, tip, '506', '506 approved\n506 again'), /duplicate/);
  assert.throws(() => decide(changed, base, tip, '506', '506'), /Invalid/);
  assert.throws(() => decide(changed, base, tip, '506,506', '506 approved'), /Duplicate/);
  assert.throws(() => decide({ ...clean, before: tip }, base, tip, '506', ''), /wrong-cut/);
  assert.throws(() => decide({ ...clean, capturesPerSide: [0, 0] }, base, tip, '506', ''), /wrong-cut/);
});


test('diagnostics do not need a landing exemption', () => {
  assert.deepEqual(decide({ ...changed, differences: [{ id: 'rename', blocking: false }] }, base, tip, '506', ''),
    { differences: 0, approvals: [] });
  assert.throws(() => decide({ ...changed, differences: [{ id: 'unknown' }] }, base, tip, '506', ''), /wrong-cut/);
});
