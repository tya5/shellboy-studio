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
  let admission;
  socket.addEventListener('message', ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
    if (!admission || !['Network.webSocketFrameSent', 'Network.webSocketFrameReceived'].includes(response.method)) return;
    const { requestId, response: frame } = response.params;
    if (frame.opcode !== 1) return;
    const message = JSON.parse(frame.payloadData);
    if (response.method === 'Network.webSocketFrameSent' && message.t === 'call'
        && message.command === 'message.send' && message.args?.text === admission.text) {
      admission.call = { requestId, id: message.id, thread: message.args.thread_id };
    } else if (response.method === 'Network.webSocketFrameReceived' && message.t === 'result'
        && admission.call?.requestId === requestId && admission.call.id === message.id) {
      admission.reply = message;
    }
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
  // The shared Message surface renders saved, pending, and streamed prose alike.
  // Read what it presents in order; do not identify messages by saved-node or local phase attributes.
  const state = () => evaluate(() => {
    const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
    return Array.from(document.querySelectorAll('.convo .msg')).filter(visible).map(row => {
      const sender = row.querySelector('.message-sender');
      const caption = sender?.querySelector('small')?.innerText.trim();
      const speaker = sender?.innerText.trim().split('\n')[0];
      const text = row.querySelector('.message-markdown')?.innerText.trim() ?? '';
      const provisional = ['Queued', 'Writing', 'Message could not be confirmed', 'Message acceptance unconfirmed'].includes(caption);
      return { speaker, text, ...(provisional ? { caption } : {}) };
    });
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
    return view.some(row => row.text === text && !row.caption) && view;
  });
  await call('Page.enable');
  await call('Network.enable');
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
    if (scenario !== 'idle') admission = { text: message };
    await send(message);
    if (scenario !== 'idle') {
      try {
        const reply = await waitFor(`${scenario} send owner reply while work is held`, () => admission.reply);
        const accepted = reply.response?.result;
        assert.equal(reply.response?.ok, true, `${scenario}: owner must acknowledge this send`);
        assert.equal(accepted?.delivery_status, 'accepted');
        assert.equal(accepted?.assignment, 'existing_turn');
        assert.equal(accepted?.thread_id, admission.call.thread);
        assert(accepted?.message_id && accepted.run_id && accepted.turn_id, `${scenario}: missing exact admission IDs`);
        assert.deepEqual(await fixture(`/entered/${scenario}`), { entered: true, released: false });
      } finally {
        admission = undefined;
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
      const expected = reload.map(row => row.text);
      assert(expected.includes(message), 'reload must contain the saved send');
      assert(expected.indexOf(message) < expected.indexOf(answer), 'saved user message must precede its answer');
      assert(!reload.some(row => row.caption), 'reload must not show provisional messages');
      if (live) {
        assert(!live.some(row => row.caption), 'live tail still shows a provisional message after the answer was saved');
        assert.deepEqual(live, reload, 'visible live conversation sequence differs from fresh reload');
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
