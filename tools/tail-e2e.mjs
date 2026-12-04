// Production browser witness for the exact Core/Studio pair. Invoked by tail-e2e.py.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { waitForCondition } from '../web/test-support/wait-for-condition.mjs';
import { launchChrome } from './chrome-pipe.mjs';

const runFile = promisify(execFile);
const [profile, control, chromeBin, core, scratch] = process.argv.slice(2);
const origin = await readFile('/dev/stdin', 'utf8');
const watchdog = { timeout: 15_000, interval: 50 };

let admission;
let replacing;
let ownerReady = false;
let thread;
let sessionId;
const browser = launchChrome(chromeBin, profile, response => {
  if (response.sessionId !== sessionId || !sessionId) return;
  if (replacing && response.method === 'Network.webSocketClosed' && response.params.requestId === replacing.previous) {
    replacing.closed = true;
  }
  if (!['Network.webSocketFrameSent', 'Network.webSocketFrameReceived'].includes(response.method)) return;
  const { requestId, response: frame } = response.params;
  if (frame.opcode !== 1) return;
  const message = JSON.parse(frame.payloadData);
  if (response.method === 'Network.webSocketFrameReceived') {
    if (message.t === 'hello' || message.t === 'owner') ownerReady = message.owner?.state === 'connected';
    if (replacing && requestId !== replacing.previous && message.t === 'hello') replacing.hello = requestId;
  }
  if (!admission) return;
  if (response.method === 'Network.webSocketFrameSent' && message.t === 'call'
      && message.command === admission.command && admission.matches(message.args)) {
    assert(!admission.call, `Duplicate ${admission.command} dispatch`);
    admission.call = { requestId, id: message.id, thread: message.args?.thread_id };
  } else if (response.method === 'Network.webSocketFrameReceived' && message.t === 'result'
      && admission.call?.requestId === requestId && admission.call.id === message.id) {
    admission.reply = message;
  }
});

let atFailure;
try {
  // The pipe owns creation and attachment under one startup watchdog.
  ({ sessionId } = await browser.attachStartupPage());
  const call = (method, params = {}) => browser.call(method, params, sessionId);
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
  // CDP sends a real pointer click at a point currently owned by the target.
  const target = (kind, text) => evaluate((kind, text) => {
    const composer = document.querySelector('#composer');
    const scope = kind === 'Send' ? composer?.closest('.composer-root') : document;
    const element = kind === 'composer' ? composer : [...(scope?.querySelectorAll('button') ?? [])].find(button =>
      (button.getAttribute('aria-label') ?? button.innerText.trim()) === kind);
    if (!element || element.matches(':disabled, [aria-disabled="true"]')) return false;
    if (kind === 'composer' && (composer.readOnly || composer.value !== '')) return false;
    if (kind === 'Send' && (document.activeElement !== composer || composer?.value !== text)) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return hit && element.contains(hit) ? { x, y } : false;
  }, kind, text);
  const click = async point => {
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  const observeAction = async (command, matches, action) => {
    const selected = { command, matches };
    admission = selected;
    try {
      await action();
      const reply = await waitForCondition(`${command} exact owner reply`, () => {
        browser.check();
        return selected.reply;
      }, watchdog);
      return { call: selected.call, reply };
    } finally {
      admission = undefined;
    }
  };
  const send = async text => {
    await click(await waitForCondition('empty hit-testable composer', () => {
      browser.check();
      return target('composer');
    }, watchdog));
    await waitForCondition('composer focused', () => {
      browser.check();
      return evaluate(() => document.activeElement?.id === 'composer');
    }, watchdog);
    await call('Input.insertText', { text });
    const point = await waitForCondition('composer text and hit-testable Send', () => {
      browser.check();
      return target('Send', text);
    }, watchdog);
    return observeAction('message.send', args => args?.text === text && args.thread_id === thread, () => click(point));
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
    await waitForCondition('new document', () => {
      browser.check();
      return evaluate(start => performance.timeOrigin !== start, leaving);
    }, watchdog);
  };
  // Require both exact History nodes in one Conversation publication. The
  // sequence comparison below still includes messages without saved identity.
  const waitPublished = (scenario, user, answer) => waitForCondition(`${scenario}: published saved send and answer in order`, async () => {
    browser.check();
    const view = await state();
    const first = view.findIndex(row => row.node === user.node && row.text === user.text);
    const last = view.findIndex(row => row.node === answer.node && row.text === answer.text);
    return first >= 0 && first < last && view;
  }, watchdog);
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
  const newThread = await waitForCondition('hit-testable New Thread control', () => {
    browser.check();
    return ownerReady && target('New thread');
  }, watchdog);
  const created = await observeAction('thread.create', () => true, () => click(newThread));
  assert.equal(created.reply.response?.ok, true, 'Core must acknowledge New Thread');
  thread = created.reply.response?.result?.thread_id;
  assert(thread, 'New Thread receipt must identify the Thread');
  const failures = [];
  try {
    await waitForCondition('created Thread composer opened', () => {
      browser.check();
      return evaluate(id =>
        location.hash === `#/conversation/${encodeURIComponent(id)}` && !!document.querySelector('#composer'), thread);
    }, watchdog);
  } catch (e) { console.error(await evaluate(() => document.body.innerText.slice(0, 1600))); throw e; }
  for (const scenario of ['idle', 'queued', 'shell', 'reconnect', 'compact', 'scroll', 'stream']) {
    const message = `e2e ${scenario} send`;
    const answer = `e2e ${scenario} answer`;
    const busy = scenario !== 'idle' && scenario !== 'stream';
    let trimmed;
    if (scenario === 'scroll') {
      const seed = await send('e2e scroll seed');
      assert.equal(seed.reply.response?.ok, true, 'Core must acknowledge the scroll seed');
      await waitForCondition('scroll seed saved by Core', async () => {
        browser.check();
        return (await history()).items.some(item => item.excerpt?.includes('Scroll fixture paragraph'));
      }, watchdog);
      await reloadPage();
      await waitForCondition('scroll seed visible', async () => {
        browser.check();
        return (await state()).some(row => row.text.startsWith('e2e scroll seed\n'));
      }, watchdog);
    }
    if (busy) {
      const start = await send(`e2e ${scenario} start`);
      assert.equal(start.reply.response?.ok, true, `${scenario}: Core must acknowledge the fixture start`);
      await waitForCondition(`${scenario} gate entered`, async () => {
        browser.check();
        return (await fixture(`/entered/${scenario}`)).entered;
      }, watchdog);
    }
    try {
      const { call: sent, reply } = await send(message);
      const accepted = reply.response?.result;
      assert.equal(reply.response?.ok, true, `${scenario}: owner must acknowledge this send`);
      assert.equal(accepted?.delivery_status, 'accepted');
      if (busy) {
        assert.equal(accepted?.assignment, 'existing_turn');
        assert.equal(accepted?.thread_id, sent.thread);
        assert(accepted?.message_id && accepted.run_id && accepted.turn_id, `${scenario}: missing exact admission IDs`);
        if (scenario === 'reconnect') {
          replacing = { previous: sent.requestId };
          const documentStart = await evaluate(() => performance.timeOrigin);
          await evaluate(() => window.closeTailWitnessSocket());
          await waitForCondition('same tab reconnects to Studio on a new socket', async () => {
            browser.check();
            return replacing.closed && replacing.hello && evaluate(start =>
              performance.timeOrigin === start, documentStart);
          }, watchdog);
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
          await waitForCondition('reader scrolled away from the newest messages', async () => {
            browser.check();
            return await target('Jump to the newest') && evaluate(() => {
              const view = document.querySelector('.convo .scroll');
              return view.scrollHeight - view.clientHeight - view.scrollTop > view.clientHeight;
            });
          }, watchdog);
        }
        assert.deepEqual(await fixture(`/entered/${scenario}`), { entered: true, released: false });
      } else if (scenario === 'stream') {
        await waitForCondition('partial answer visible before completion', async () => {
          browser.check();
          return (await state()).some(row => row.text === 'e2e stream' && !row.node);
        }, watchdog);
        assert.deepEqual(await fixture('/entered/stream'), { entered: true, released: false });
        assert(!(await history()).items.some(item => ['e2e stream', answer].includes(item.excerpt)),
          'the visible preview must not be a saved answer');
        console.log('stream: provisional answer visible while completion held');
      }
    } finally {
      if (scenario !== 'idle') await fixture(`/release/${scenario}`, 'POST');
    }
    const saved = await waitForCondition(`${scenario}: Core saved the send and answer`, async () => {
      browser.check();
      const path = (await history()).items;
      const user = path.find(item => item.excerpt === message);
      const response = path.find(item => item.excerpt === answer);
      return user?.node_id && response?.node_id && { user: user.node_id, answer: response.node_id, path };
    }, watchdog);
    if (scenario === 'scroll') {
      const jump = await waitForCondition('hit-testable Jump to the newest after the send is saved', () => {
        browser.check();
        return target('Jump to the newest');
      }, watchdog);
      await click(jump);
    }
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
} catch (error) {
  atFailure = browser.status();
  throw error;
} finally {
  const { outcome, tail, stderrComplete } = await browser.close();
  if (atFailure !== undefined || !stderrComplete) {
    const fragment = origin.slice(origin.indexOf('#') + 1);
    console.error(`Chrome exit status: ${outcome}${atFailure === undefined ? "" : ` (when failure was detected: ${atFailure})`}\nChrome stderr tail${stderrComplete ? "" : " (incomplete)"}:\n${(origin.includes('#') && fragment ? tail.replaceAll(fragment, '[redacted]') : tail) || '(empty)'}`);
  }
}
