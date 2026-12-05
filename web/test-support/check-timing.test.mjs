import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { designCaptures, scriptTimingProblems, timingProblems, witnessTimingProblems } from './check-timing.mjs';
import { waitForCondition } from './wait-for-condition.mjs';

for (const [name, code] of Object.entries({
  'timer': 'await new Promise(resolve => setTimeout(resolve, 10));',
  'timer import alias': "import { setTimeout as delay } from 'node:timers/promises'; await delay(10);",
  'local timer alias': 'const delay = setTimeout; await delay(10);',
  'chained timer alias': 'const timer = window.setTimeout; const delay = timer; await delay(10);',
  'shorthand destructuring': 'const { requestAnimationFrame } = window; await new Promise(requestAnimationFrame);',
  'destructured default alias': 'const { delay = setTimeout } = options; await delay(1);',
  'sleep': 'await sleep(10);',
  'Playwright timeout': 'await page.waitForTimeout(10);',
  'frame loop': 'for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);',
  'frame call': 'await new Promise(resolve => window.requestAnimationFrame(resolve));',
  'full inventory': "await waitForCondition('ready', () => expect(t.sent).toEqual(frames));",
  'aliased inventory': "const trace = t.sent; await waitForCondition('ready', () => expect(trace).toEqual(expected));",
  'aliased count': "const log = t.calls('status'); const trace = log; await waitForCondition('ready', () => trace.length > 0);",
  'imported wait alias': "import { waitForCondition as observe } from './wait-for-condition.mjs'; await observe('ready', () => t.sent.length > 0);",
  'local wait alias': "const observe = waitForCondition; const ready = () => t.sent.length > 0; await observe('ready', ready);",
  'named predicate': "const ready = () => t.sent.length > 0; await waitForCondition('ready', ready);",
  'named function alias': "function ready() { return t.sent.length > 0; } const check = ready; await waitForCondition('ready', check);",
  'call count': "await waitForCondition('ready', () => t.calls('status').length === 2);",
  'plain poll': "await waitForCondition('ready', () => rendered());",
  'testing-library waitFor alias': "import { waitFor as observe } from '@testing-library/dom'; await observe(check);",
  'testing-library findBy': "await screen.findByRole('button');",
  'testing-library findAllBy alias': "const { findAllByText: result } = screen; await result('a');",
  'expect poll': 'await expect.poll(check).toBe(true);',
  'timer loop': 'while (!ready) await new Promise(resolve => setTimeout(resolve, 10));',
  'mock count': 'await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));',
  'count in readiness loop': 'while (t.sent.length < 2) await flush();',
})) test(`refuses ${name}`, () => assert.match(timingProblems('example.test.ts', code).join('\n'), /example\.test\.ts:1:/));

test('allows exact request reservations, causal assertions, and controlled frame delivery', () => {
  const code = `
    const receipt = fixture.request('status', call => call.id === id);
    act(() => trigger.click());
    const request = await receipt;
    await act(async () => { fixture.ok(request.id, result); });
    expect(target.textContent).toBe('Ready');
    vi.advanceTimersByTime(100);
    clock.deliver();
    expect(clock.pending).toBe(0);
  `;
  assert.deepEqual(timingProblems('example.test.ts', code), []);
});

test('returns an observable value and propagates an explicit caller cancellation', async () => {
  const receipt = { id: 42 };
  assert.equal(await waitForCondition('owner receipt', () => receipt), receipt);
  await assert.rejects(waitForCondition('missing receipt', () => false, { signal: AbortSignal.abort() }), /missing receipt/);
});


test('rejects timed polling in Python and shell tool paths', () => {
  assert.equal(scriptTimingProblems('tools/owner.py', 'while owner.poll() is None:\n    time.sleep(0.25)', 'python').length, 2);
  assert.equal(scriptTimingProblems('tools/smoke.sh', 'until received; do\n  sleep 1\ndone', 'shell').length, 1);
  assert.deepEqual(scriptTimingProblems('tools/owner.py', 'event = queue.get(timeout=remaining(deadline))', 'python'), []);
});


test('real browser tools reject even exact-state polling', () => {
  const code = "await waitForCondition('visible editor', () => document.querySelector('#composer'));";
  assert.ok(timingProblems('tools/tail-e2e.mjs', code, { eventsOnly: true }).length > 0);
  assert.deepEqual(timingProblems('tools/tail-e2e.mjs', "await once(events, 'change', { signal: watchdog });", { eventsOnly: true }), []);
});


test('shell lint checks command positions and ignores quoted prose', () => {
  const code = "if ready; then sleep 1; fi\nwhile ready; do command /bin/sleep 1; done\necho 'then sleep 1' # sleep 2";
  assert.deepEqual(scriptTimingProblems('capture.sh', code, 'shell').map(problem => problem.split(':')[1]), ['1', '2']);
});

test('finds the nested docs/design capture class across languages', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-timing-'));
  try {
    const nested = join(root, 'feature');
    mkdirSync(nested);
    const names = ['capture.mjs', 'capture-pair.sh', 'capture2.py'];
    for (const name of [...names, 'README.md', 'preview.mjs']) writeFileSync(join(nested, name), '');
    assert.deepEqual([...designCaptures(root)].sort(), names.map(name => join(nested, name)).sort());
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test('the witness scan dispatches the checked-in extensionless opener as Python', () => {
  const web = fileURLToPath(new URL('../', import.meta.url));
  const opener = join(web, '../tools/fixtures/xdg-open');
  const check = code => witnessTimingProblems(web, file => file === opener ? code : '');
  const location = `${join('..', 'tools', 'fixtures', 'xdg-open')}:2:`;
  assert.ok(check('#!/usr/bin/env python3\ntime.sleep(1)').some(problem => problem.startsWith(location)));
  assert.deepEqual(check('#!/usr/bin/env python3\nevent.wait(timeout=remaining(deadline))'), []);
});
