// Production browser witness for the exact Core/Studio pair. Invoked by tail-e2e.py.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [profile, control, chromeBin] = process.argv.slice(2);
const origin = await readFile('/dev/stdin', 'utf8');
const browser = spawn(chromeBin, [
  '--headless', '--window-size=1440,960', '--lang=en-US', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-extensions', '--no-proxy-server',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let browserError;
browser.on('error', (error) => { browserError = error; });
let socket;

async function waitFor(label, observe) {
  const deadline = Date.now() + 15_000;
  do {
    if (browserError) throw browserError;
    if (browser.exitCode !== null) throw new Error(`Chrome exited (${browser.exitCode})`);
    const result = await observe();
    if (result) return result;
    await delay(50); // Wait only on observable UI or fixture state, never to advance a scenario.
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${label}`);
}

try {
  const port = await waitFor('Chrome DevTools port', async () => {
    const ready = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    return ready?.split('\n')[0];
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  const pending = new Map();
  let next = 0;
  socket.addEventListener('message', ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
  });
  async function call(method, params = {}) {
    const id = ++next;
    try {
      const response = await Promise.race([
        new Promise(resolve => { pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); }),
        delay(5000, null, { ref: false }),
      ]);
      if (!response || response.error) throw new Error(`${method}: ${response?.error.message ?? 'no DevTools response'}`);
      return response.result;
    } finally { pending.delete(id); }
  }
  async function evaluate(fn, ...args) {
    const response = await call('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  }
  const state = () => evaluate(() => {
    const visible = element => element.getClientRects().length > 0;
    const tail = Array.from(document.querySelectorAll('.convo [data-node]')).filter(visible).map(row => ({
      id: row.dataset.node, text: Array.from(row.querySelectorAll('.message-markdown')).filter(visible).map(body => body.innerText),
    }));
    const pending = Array.from(document.querySelectorAll('.convo [data-pending-own-message]')).filter(visible).map(row => ({
      phase: row.dataset.pendingPhase, text: row.innerText,
    }));
    return { tail, pending };
  });
  const send = async text => {
    await waitFor('composer available', () => evaluate(() => {
      const input = document.querySelector('#composer');
      if (!input || input.disabled) return false;
      input.focus();
      return true;
    }));
    await call('Input.insertText', { text });
    await waitFor('Send button enabled', () => evaluate(() => {
      const button = document.querySelector('button[aria-label="Send"]');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }));
  };
  const fixture = async (path, method = 'GET') => {
    const response = await fetch(`${control}${path}`, { method, signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Fixture ${path}: ${response.status}`);
    return response.json();
  };
  const waitSaved = text => waitFor(`saved ${text}`, async () => {
    const view = await state();
    return view.tail.some(row => row.text.includes(text)) && view;
  });
  await call('Page.enable');
  await call('Page.navigate', { url: origin });
  await waitFor('new Thread control', () => evaluate(() => {
    if (!document.body.innerText.split('\n').includes('Connected')) return false;
    const button = [...document.querySelectorAll('button')].find(button =>
      (button.getAttribute('aria-label') ?? button.innerText.trim()) === 'New thread' && button.getClientRects().length && !button.disabled);
    if (!button) return false;
    button.click();
    return true;
  }));
  const failures = [];
  try { await waitFor('Thread opened', () => evaluate(() => !!document.querySelector('#composer'))); } catch (e) { console.error(await evaluate(() => document.body.innerText.slice(0, 1600))); throw e; }
  for (const scenario of ['idle', 'queued', 'shell']) {
    const message = `e2e ${scenario} send`;
    const answer = `e2e ${scenario} answer`;
    if (scenario !== 'idle') {
      await send(`e2e ${scenario} start`);
      await waitFor(`${scenario} gate entered`, async () => (await fixture(`/entered/${scenario}`)).entered);
    }
    await send(message);
    if (scenario !== 'idle') {
      try {
        await waitFor(`${scenario} send accepted while work is held`, async () => (await state()).pending.some(
          row => row.phase !== 'sending' && row.text.includes(message),
        ));
      } finally {
        await fixture(`/release/${scenario}`, 'POST');
      }
    }
    let live;
    try { live = await waitSaved(answer); }
    catch (error) { failures.push(`${scenario}: ${error.message}; live tail ${JSON.stringify(await state())}`); }
    const leaving = await evaluate(() => performance.timeOrigin);
    await call('Page.reload');
    await waitFor('new document', () => evaluate(start => performance.timeOrigin !== start, leaving));
    const reload = await waitSaved(answer);
    try {
      const expected = reload.tail.flatMap(row => row.text);
      assert(expected.includes(message), 'reload must contain the saved send');
      assert(expected.indexOf(message) < expected.indexOf(answer), 'saved user message must precede its answer');
      assert.deepEqual(reload.pending, [], 'reload must not show pending rows');
      if (live) {
        assert.deepEqual(live.pending, [], 'live tail still shows a pending row after its answer was saved');
        assert.deepEqual(live.tail, reload.tail, 'live tail differs from fresh reload');
      }
      console.log(`${scenario}: fresh reload contains the saved send and answer${live ? '; live matches' : ''}`);
    } catch (error) { failures.push(`${scenario}: ${error.message}`); }
  }
  assert.equal(failures.length, 0, failures.join('\n'));
} finally {
  socket?.close();
  if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
    const exited = once(browser, 'exit');
    browser.kill();
    if (!await Promise.race([exited, delay(3000, null, { ref: false })])) {
      browser.kill('SIGKILL');
      await exited;
    }
  }
}
