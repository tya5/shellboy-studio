import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scriptTimingProblems, witnessTimingProblems } from './check-timing.mjs';

test('rejects timed polling in Python and shell tool paths', () => {
  assert.equal(scriptTimingProblems('tools/owner.py', 'while owner.poll() is None:\n    time.sleep(0.25)', 'python').length, 2);
  assert.equal(scriptTimingProblems('tools/smoke.sh', 'until received; do\n  sleep 1\ndone', 'shell').length, 1);
  assert.deepEqual(scriptTimingProblems('tools/owner.py', 'event = queue.get(timeout=remaining(deadline))', 'python'), []);
});


test('shell lint checks command positions and ignores quoted prose', () => {
  const code = "if ready; then sleep 1; fi\nwhile ready; do command /bin/sleep 1; done\necho 'then sleep 1' # sleep 2";
  assert.deepEqual(scriptTimingProblems('capture.sh', code, 'shell').map(problem => problem.split(':')[1]), ['1', '2']);
});

test('checks non-JS helpers by directory ownership, including extensionless tools', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-timing-'));
  try {
    const tools = join(root, 'tools', 'support');
    mkdirSync(tools, { recursive: true });
    mkdirSync(join(root, 'src'));
    writeFileSync(join(tools, 'open'), '#!/usr/bin/env python3\ntime.sleep(1)');
    writeFileSync(join(tools, 'helper.sh'), '#!/bin/sh\nsleep 1');
    writeFileSync(join(tools, 'helper.mjs'), 'await sleep(1)');
    writeFileSync(join(root, 'src', 'main.py'), 'time.sleep(1)');
    const locations = witnessTimingProblems(root, ['tools']).map(problem => problem.split(':').slice(0, 2).join(':'));
    assert.deepEqual(locations.sort(), [`${join('tools', 'support', 'helper.sh')}:2`, `${join('tools', 'support', 'open')}:2`]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
