import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyLook } from './landing-look.mjs';

const base = 'a'.repeat(40), tip = 'b'.repeat(40);
const clean = { before: base, after: tip, catalogues: [tip, tip], capturesPerSide: [4, 4], differences: [], blockingCaptureIds: [] };

test('accepts a clean exact comparison even with geometry diagnostics', () => {
  verifyLook({ ...clean, differences: [{ id: 'story-desktop-dark', blocking: false }] }, base, tip);
});

test('rejects named visual blockers with no in-job exemption', () => {
  const id = 'story-desktop-dark';
  assert.throws(() => verifyLook({ ...clean, differences: [{ id, blocking: true }], blockingCaptureIds: [id] }, base, tip), /Visual differences in 1 capture/);
});

test('rejects mismatched capture IDs or evidence from the wrong cut', () => {
  assert.throws(() => verifyLook({ ...clean, blockingCaptureIds: ['unmatched'] }, base, tip), /Inconsistent/);
  assert.throws(() => verifyLook({ ...clean, before: tip }, base, tip), /wrong-cut/);
  assert.throws(() => verifyLook({ ...clean, capturesPerSide: [0, 0] }, base, tip), /wrong-cut/);
});
