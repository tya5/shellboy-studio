// Production browser witness for the exact Core/Studio pair. Invoked by tail-e2e.py.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const runFile = promisify(execFile);
const [profile, control, chromeBin, core, scratch] = process.argv.slice(2);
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
  let replacing;
  let ownerReady = false;
  let thread;
  socket.addEventListener('message', ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
    if (replacing && response.method === 'Network.webSocketClosed' && response.params.requestId === replacing.previous) {
      replacing.closed = true;
    }
    if (!['Network.webSocketFrameSent', 'Network.webSocketFrameReceived'].includes(response.method)) return;
    const { requestId, response: frame } = response.params;
    if (frame.opcode !== 1) return;
    const message = JSON.parse(frame.payloadData);
    if (response.method === 'Network.webSocketFrameReceived') {
      if (message.t === 'hello' || message.t === 'owner') ownerReady = message.owner?.state === 'connected';
      if (replacing?.closed && requestId !== replacing.previous && message.t === 'hello') replacing.hello = true;
    }
    if (!admission) return;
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
  // Use node identity only for publication, not to filter the rendered sequence.
  const state = () => evaluate(() => {
    const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
    return Array.from(document.querySelectorAll('.convo .msg')).filter(visible).map(row => {
      const header = row.querySelector('.message-sender')?.innerText.trim();
      const text = row.querySelector('.message-markdown')?.innerText.trim() ?? '';
      const node = row.closest('.conversation-row')?.dataset.node;
      return { header, text, node };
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
  const coreEnv = Object.fromEntries([
    'HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR',
    'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP',
  ].map(key => [key, join(scratch, key.toLowerCase())]));
  const owner = async (...args) => {
    const { stdout } = await runFile(core, [
      '--data-dir', join(scratch, 'data'), '--config', join(scratch, 'config.toml'), ...args,
    ], { cwd: scratch, env: coreEnv, timeout: 5000 });
    const response = JSON.parse(stdout);
    assert.equal(response.ok, true, `Core rejected ${args.slice(0, 2).join(' ')}: ${JSON.stringify(response.error)}`);
    return response.result;
  };
  const history = () => owner('history', 'window', '--thread', thread, '--before', '64', '--after', '0');
  const reloadPage = async () => {
    const leaving = await evaluate(() => performance.timeOrigin);
    await call('Page.reload');
    await waitFor('new document', () => evaluate(start => performance.timeOrigin !== start, leaving));
  };
  const jumpNewest = click => evaluate(activate => {
    const button = [...document.querySelectorAll('button')].find(el => el.innerText.trim() === 'Jump to the newest' && el.getClientRects().length);
    if (activate) button?.click();
    return !!button;
  }, click);
  // Require both exact History nodes in one Conversation publication. The
  // sequence comparison below still includes messages without saved identity.
  const waitPublished = (scenario, user, answer) => waitFor(`${scenario}: published saved send and answer in order`, async () => {
    const view = await state();
    const first = view.findIndex(row => row.node === user.node && row.text === user.text);
    const last = view.findIndex(row => row.node === answer.node && row.text === answer.text);
    return first >= 0 && first < last && view;
  });
  const rendered = view => view.map(({ header, text }) => ({ header, text }));
  await call('Page.enable');
  await call('Network.enable');
  // Keep the native socket and protocol; only close it when the reconnect scenario asks.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        window.closeTailWitnessSocket = () => this.close();
      }
    };
  ` });
  await call('Page.navigate', { url: origin });
  await waitFor('new Thread control', () => ownerReady && evaluate(() => {
    const button = [...document.querySelectorAll('button')].find(button =>
      (button.getAttribute('aria-label') ?? button.innerText.trim()) === 'New thread' && button.getClientRects().length && !button.disabled);
    if (!button) return false;
    button.click();
    return true;
  }));
  const failures = [];
  try { await waitFor('Thread opened', () => evaluate(() => !!document.querySelector('#composer'))); } catch (e) { console.error(await evaluate(() => document.body.innerText.slice(0, 1600))); throw e; }
  for (const scenario of ['idle', 'queued', 'shell', 'reconnect', 'compact', 'scroll', 'stream']) {
    const message = `e2e ${scenario} send`;
    const answer = `e2e ${scenario} answer`;
    const busy = scenario !== 'idle' && scenario !== 'stream';
    let trimmed;
    if (scenario === 'scroll') {
      await send('e2e scroll seed');
      await waitFor('scroll seed saved by Core', async () => (await history()).items.some(item => item.excerpt?.includes('Scroll fixture paragraph')));
      await reloadPage();
      await waitFor('scroll seed visible', async () => (await state()).some(row => row.text.startsWith('e2e scroll seed\n')));
    }
    if (busy) {
      await send(`e2e ${scenario} start`);
      await waitFor(`${scenario} gate entered`, async () => (await fixture(`/entered/${scenario}`)).entered);
    }
    admission = { text: message };
    await send(message);
    try {
      const reply = await waitFor(`${scenario} send owner reply`, () => admission.reply);
      const accepted = reply.response?.result;
      assert.equal(reply.response?.ok, true, `${scenario}: owner must acknowledge this send`);
      assert.equal(accepted?.delivery_status, 'accepted');
      thread = admission.call.thread;
      if (busy) {
        assert.equal(accepted?.assignment, 'existing_turn');
        assert.equal(accepted?.thread_id, admission.call.thread);
        assert(accepted?.message_id && accepted.run_id && accepted.turn_id, `${scenario}: missing exact admission IDs`);
        if (scenario === 'reconnect') {
          replacing = { previous: admission.call.requestId };
          const documentStart = await evaluate(() => performance.timeOrigin);
          await evaluate(() => window.closeTailWitnessSocket());
          await waitFor('same tab reconnects to Studio on a new socket', async () => replacing.hello && evaluate(start =>
            performance.timeOrigin === start, documentStart));
          replacing = undefined;
        } else if (scenario === 'compact') {
          const old = (await history()).items.find(item => item.excerpt === 'e2e idle answer');
          assert(old?.node_id, 'compaction needs the earlier saved answer on the selected path');
          trimmed = old.node_id;
          const request = await owner('compact', '--thread', thread, '--trim', '--to', trimmed);
          assert.equal(request.status, 'queued', 'Core must queue the trim while the send is held');
        } else if (scenario === 'scroll') {
          await evaluate(() => document.querySelector('.convo .scroll').focus());
          await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
          await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
          await waitFor('reader scrolled away from the newest messages', async () => await jumpNewest(false) && evaluate(() => {
            const view = document.querySelector('.convo .scroll');
            return view.scrollHeight - view.clientHeight - view.scrollTop > view.clientHeight;
          }));
        }
        assert.deepEqual(await fixture(`/entered/${scenario}`), { entered: true, released: false });
      } else if (scenario === 'stream') {
        await waitFor('partial answer visible before completion', async () =>
          (await state()).some(row => row.text === 'e2e stream' && !row.node));
        assert.deepEqual(await fixture('/entered/stream'), { entered: true, released: false });
        assert(!(await history()).items.some(item => ['e2e stream', answer].includes(item.excerpt)),
          'the visible preview must not be a saved answer');
        console.log('stream: provisional answer visible while completion held');
      }
    } finally {
      admission = undefined;
      if (scenario !== 'idle') await fixture(`/release/${scenario}`, 'POST');
    }
    const saved = await waitFor(`${scenario}: Core saved the send and answer`, async () => {
      const path = (await history()).items;
      const user = path.find(item => item.excerpt === message);
      const response = path.find(item => item.excerpt === answer);
      return user?.node_id && response?.node_id && { user: user.node_id, answer: response.node_id, path };
    });
    if (scenario === 'scroll') assert(await jumpNewest(true), 'the reader must still be away after the send is saved');
    if (trimmed) assert(!saved.path.some(item => item.node_id === trimmed), 'compaction must remove the selected prefix');
    const published = () => waitPublished(scenario, { node: saved.user, text: message }, { node: saved.answer, text: answer });
    let live;
    try { live = await published(); }
    catch (error) { failures.push(`${scenario}: ${error.message}; live tail ${JSON.stringify(rendered(await state()).map(row => ({ ...row, text: row.text.slice(0, 100) })))}`); }
    await reloadPage();
    const reload = await published();
    try {
      if (live) assert.deepEqual(rendered(live), rendered(reload), 'visible live conversation sequence differs from fresh reload');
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
