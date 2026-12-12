import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { launchChrome } from './chrome-pipe.mjs';

const run = promisify(execFile);
const [chrome, core, root, budget] = process.argv.slice(2);
const watchdog = AbortSignal.timeout(Number(budget));
const url = await readFile('/dev/stdin', 'utf8');
const env = Object.fromEntries(['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR',
  'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP'].map(key => [key, join(root, key.toLowerCase())]));
async function owner(...args) {
  const { stdout } = await run(core, ['--data-dir', join(root, 'data'), '--config', join(root, 'config.toml'), ...args],
    { cwd: root, env, signal: watchdog });
  const reply = JSON.parse(stdout);
  assert.equal(reply.ok, true, JSON.stringify(reply.error));
  return reply.result;
}
const { thread_id: thread } = await owner('thread', 'create');
const before = 'Summary image: before';
const after = 'Summary image: after';
const rename = title => owner('thread', 'set', '--thread', thread, '--title', title);
await rename(before);

const changed = new EventEmitter();
const exact = new Set();
const reads = [];
let sessionId, baseline, armed, image;
let phase = 'attach Chrome and accept the exact baseline';
const browser = launchChrome(chrome, join(root, 'chrome'), event => {
  if (event.sessionId !== sessionId) return;
  const sent = event.method === 'Network.webSocketFrameSent';
  if (!sent && event.method !== 'Network.webSocketFrameReceived') return;
  const { requestId, response } = event.params;
  if (response.opcode !== 1) return;
  const message = JSON.parse(response.payloadData);
  const id = `${requestId}:${message.id}`;
  if (sent && message.t === 'call' && message.command === 'thread.list') {
    const args = message.args ?? {};
    const hydrates = args.thread_ids?.includes(thread);
    if (hydrates) exact.add(id);
    if (armed && (hydrates || args.order === 'created' && !args.parent && args.archived !== 'only' && !args.tags?.includes('pin'))) reads.push(args);
  } else if (!sent && message.t === 'result' && exact.delete(id)) {
    const value = message.response?.result;
    if (!armed && value?.items?.some(row => row.thread_id === thread && row.title === before)) baseline = value.change_cursor;
  } else if (!sent && armed && message.t === 'changed') {
    const page = message.summaries;
    if (page?.from === baseline && page.changes.some(change => change.thread_id === thread && change.summary?.title === after)) image = page;
  }
  changed.emit('fact');
}, watchdog, () => changed.emit('fact'));
async function observed(select) {
  for (;;) {
    browser.check();
    const value = select();
    if (value) return value;
    await once(changed, 'fact', { signal: watchdog });
  }
}

let waitSocket;
try {
  ({ sessionId } = await browser.attachStartupPage());
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  async function evaluate(fn, ...args) {
    const response = await call('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  }
  // Install the observation before navigating; sample every DOM publication, not a timed poll.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `(${(id, oldTitle, newTitle) => {
    let armed = false;
    let key;
    let start, end;
    globalThis.summaryBaseline = new Promise(resolve => { start = resolve; });
    globalThis.summaryRendered = new Promise(resolve => { end = resolve; });
    const observer = new MutationObserver(sample);
    function sample() {
      const pane = document.querySelector('.side-list');
      const links = [...(pane?.querySelectorAll('a[id^="thread-link-sidebar-"]') ?? [])];
      const row = links.find(link => link.getAttribute('href')?.endsWith(id) && (key === undefined || key === link.id));
      const title = row?.textContent;
      if (!armed) {
        if (title?.includes(oldTitle) && row.getClientRects().length) { key = row.id; start(key); }
      } else if (!row?.getClientRects().length || pane.querySelector('.loadrows, .side-note')) {
        observer.disconnect();
        end({ error: 'sidebar row disappeared or a loading/empty indicator appeared' });
      } else if (title?.includes(newTitle)) {
        observer.disconnect();
        end({ key: row.id });
      }
    }
    globalThis.armSummaryObservation = () => { armed = true; sample(); };
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }})(${JSON.stringify(thread)}, ${JSON.stringify(before)}, ${JSON.stringify(after)});` });
  await call('Network.enable');
  await call('Page.enable');
  const loaded = await call('Page.navigate', { url });
  assert(!loaded.errorText, loaded.errorText);
  const key = await evaluate(() => globalThis.summaryBaseline);
  await observed(() => baseline);
  await evaluate(() => globalThis.armSummaryObservation());
  phase = 'observe the exact-fence Core wait outstanding before the write';
  waitSocket = createConnection(join(root, 'wait'));
  const lines = createInterface({ input: waitSocket })[Symbol.asyncIterator]();
  const abortWait = () => waitSocket.destroy();
  watchdog.addEventListener('abort', abortWait, { once: true });
  waitSocket.write(JSON.stringify(baseline) + '\n');
  assert.equal((await lines.next()).value, '"pending"');
  phase = 'write the new title and observe the same sidebar occurrence';
  armed = true;
  await rename(after);
  const rendered = await evaluate(() => globalThis.summaryRendered);
  assert(!rendered?.error, rendered?.error);
  assert.equal(rendered?.key, key);
  const joined = await observed(() => image);
  assert.deepEqual(JSON.parse((await lines.next()).value), { status: 'changed', change_cursor: joined.to },
    'the outstanding Core wait must return the very edge Studio publishes');
  assert.deepEqual(reads, [], 'the sidebar must not ask for a list or exact-row read after the write boundary');
  console.log('CHROME_SUMMARY_IMAGE_OK: outstanding Core wait returned the joined image, same visible sidebar occurrence, no loading/empty publication or sidebar thread.list');
} catch (error) {
  console.error(`Summary image witness: ${phase}`, error);
  process.exitCode = 1;
} finally {
  waitSocket?.destroy();
  await browser.close();
}
