// Production browser witness for the exact Core/Studio pair. Invoked by tail-e2e.py.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { write } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EventEmitter, once } from 'node:events';
import { launchChrome } from './chrome-pipe.mjs';
import { watchReadingAnchor, checkReadingAnchor } from './reading-anchor-witness.mjs';

const newestLabel = 'Jump to the newest message';
const runFile = promisify(execFile);
const [profile, control, chromeBin, core, scratch, budget, mode, captures] = process.argv.slice(2);
const origin = await readFile('/dev/stdin', 'utf8');
const watchdog = AbortSignal.timeout(Number(budget));
const events = new EventEmitter();
async function eventValue(read) {
  for (;;) {
    browser.check();
    const result = read();
    if (result) return result;
    await once(events, 'change', { signal: watchdog });
  }
}
const historyCalls = new Map();
// Every node item seen in a History window result or image, and every node whose body the page read.
const savedItems = new Map();
// The provider's mixed commentary (tail-e2e.py MIXED_TEXT).
const MIXED_TEXT = 'e2e mixed ' + Array.from({ length: 3500 }, (_, i) => `m${String(i).padStart(5, '0')}`).join(' ') + ' MIXED_END';
const bodyReads = new Set();
// What can move the Thread's History, and every history.window the page sent for it, in the order seen (Studio #639).
// Printed when the adoption witness fails, so the next hit names its path.
const historyJournal = [];
let journalSeq = 0;
let recordAdoptionRows = false;
function journal(entry) {
  historyJournal.push({ n: ++journalSeq, at: performance.now(), ...entry });
  if (historyJournal.length > 1024) historyJournal.shift();
  return journalSeq;
}
function printJournal(mark, end) {
  // One write: separate asynchronous writes to stderr may land out of order.
  diagnostic([`History journal for ${thread} (+ms from the release; release after entry ${mark.n}):`,
    ...historyJournal.filter(entry => entry.n > mark.n - 16 && entry.n <= end).map(({ n, at, rows, ...entry }) =>
      `  ${String(n).padStart(4)} ${n <= mark.n ? 'before' : 'after '} ${String(Math.round(at - mark.at)).padStart(6)}ms ${JSON.stringify(entry)}`)].join('\n'));
}
function historyRows(items) {
  return items?.map(({ node_id, kind, excerpt, selection }) => [node_id, kind, excerpt, selection?.ordinal]);
}
function checkAdoptionJournal(entries, release, end, saved) {
  let next = release + 1;
  let adopted;
  const bare = [];
  const reads = new Set();
  for (const entry of entries) {
    if (entry.n <= release || entry.n > end) continue;
    assert.equal(entry.n, next++, 'cannot tell which change caused a read: History journal has a gap');
    const change = entry.changed;
    if (change) {
      assert(Array.isArray(change.images) && Array.isArray(change.ends) && typeof change.unchanged === 'boolean',
        'cannot tell which change caused a read: incomplete changed frame');
      const image = change.images.find(image => image.node === saved.answer);
      if (!adopted && image) adopted = image;
      else if (adopted && !change.images.length && !change.ends.length && !change.unchanged) {
        bare.push(entry.n);
      }
    }
    if (entry.sent === 'history.window') {
      assert(adopted && bare.length, `History request ${entry.id} at journal entry ${entry.n} has no preceding bare changed frame after adoption`);
      bare.shift();
      reads.add(entry.n);
    }
    if (entry.result !== undefined && reads.delete(entry.call)) {
      assert(entry.ok && entry.fenced && entry.rows?.length, `cannot tell what History request ${entry.result} returned`);
      assert.equal(entry.revision, adopted.revision, `History request ${entry.result} changed the adopted revision`);
      assert.equal(entry.total, adopted.total, `History request ${entry.result} changed the adopted total`);
      assert.deepEqual(entry.rows, historyRows(saved.path.slice(-entry.rows.length)), `History request ${entry.result} changed the adopted rows`);
    }
  }
  assert.equal(next, end + 1, 'cannot tell which change caused a read: History journal is incomplete');
  assert(adopted, 'cannot tell which change caused a read: the adopted image was not recorded');
}
let tailCut;
let savedReceipt;
let documentLoader;
let documentFrame;
let reload;
let reloadSequence = 0;
const documentStatuses = new Map();

let admission;
let replacing;
let ownerReady = false;
let thread;
let sessionId;
let phase = 'attach the exact page';
let lastObservation;
// The Python watchdog can kill the driver before Node's catch/finally runs.
// Keep the latest phase and changed measurements in inherited stderr.
function diagnostic(message) {
  try { write(2, `Tail witness: ${message}\n`, () => {}); } catch { /* stderr is optional. */ }
}
function enter(next) {
  phase = next;
  lastObservation = undefined;
  diagnostic(phase);
}
diagnostic(phase);
const browser = launchChrome(chromeBin, profile, response => {
  if (response.sessionId !== sessionId || !sessionId) return;
  if (response.method === 'Runtime.bindingCalled' && response.params.name === 'tailWitnessGeometry') {
    try {
      const [observedPhase, geometry] = JSON.parse(response.params.payload);
      const payload = JSON.stringify(geometry);
      if (observedPhase === phase && payload !== lastObservation) {
        lastObservation = payload;
        diagnostic(`${phase}: ${payload}`);
      }
    } catch { /* Diagnostic events do not participate in the witness. */ }
    return;
  }
  try {
    if (response.method === 'Network.responseReceived' && response.params.type === 'Document') {
      documentStatuses.set(response.params.loaderId, response.params.response.status);
    }
    if (reload && response.method === 'Page.lifecycleEvent' && response.params.name === 'load') {
      const { frameId, loaderId } = response.params;
      if (frameId === reload.frame && loaderId !== reload.leaving) reload.loaded.add(loaderId);
    }
    if (reload && response.method === 'Runtime.executionContextCreated') {
      const { context } = response.params;
      if (context.name === reload.world && context.auxData?.frameId === reload.frame) reload.context = context;
    }
    if (reload?.context && (response.method === 'Runtime.executionContextsCleared'
        || response.method === 'Runtime.executionContextDestroyed'
        && response.params.executionContextUniqueId === reload.context.uniqueId)) {
      throw new Error('reload document context was retired before its rendered History observation settled');
    }
    if (response.method === 'Page.frameNavigated' && !response.params.frame.parentId) {
      const { id, loaderId } = response.params.frame;
      if (reload) {
        assert.equal(id, reload.frame, 'main frame changed during reload');
        assert(!reload.loader || reload.loader === loaderId, 'reload document was replaced before observation');
        if (loaderId !== reload.leaving) {
          reload.loader = loaderId;
          reload.leavingJournalSeq ??= journalSeq;
          recordAdoptionRows = false;
        }
      }
      documentFrame = id;
      documentLoader = loaderId;
      ownerReady = false;
      savedReceipt = undefined;
      historyCalls.clear();
      tailCut = undefined;
    }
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
    const key = `${requestId}:${message.id}`;
    if (response.method === 'Network.webSocketFrameSent' && message.t === 'call' && message.command === 'history.read' && message.args?.node_id) {
      bodyReads.add(message.args.node_id);
    }
    if (response.method === 'Network.webSocketFrameSent' && message.t === 'call' && message.command === 'history.window' && message.args?.thread_id === thread) {
      historyCalls.set(key, journal({ sent: 'history.window', id: message.id, args: message.args }));
    }
    if (response.method === 'Network.webSocketFrameReceived' && thread) {
      if (message.t === 'result' && historyCalls.has(key)) {
        const cut = message.response?.ok ? message.response.result : undefined;
        journal({ result: message.id, call: historyCalls.get(key), ok: !!cut, ...(cut ? { revision: cut.revision, total: cut.total, fenced: !!cut.change_cursor,
          ...(recordAdoptionRows && { rows: historyRows(cut.items) }),
          last: cut.items?.at(-1)?.node_id, placement: cut.placement && { read_sequence: cut.placement.read_sequence,
            outstanding_inputs: cut.placement.outstanding_inputs, live: cut.placement.live, terminal: cut.placement.terminal } }
          : { error: message.response?.error?.code ?? message.error?.code }) });
      } else if (message.t === 'changed' && message.thread_ids?.includes(thread)) {
        journal({ changed: {
          unchanged: message.history_unchanged?.includes(thread) ?? false,
          images: (message.history ?? []).filter(offer => offer.thread_id === thread).map(({ seq, history: image }) => ({ seq,
            base_revision: image?.base_revision, revision: image?.revision, total: image?.total,
            predecessor: image?.predecessor_node_id, node: image?.row?.node_id, kind: image?.row?.kind })),
          ends: (message.history_ends ?? []).filter(end => end.thread_id === thread)
            .map(({ seq, attempt_id, reply_id, outcome }) => ({ seq, attempt_id, reply_id, outcome })),
          ...(message.retention_changed && { retention_changed: true }), ...(message.index_changed && { index_changed: true }),
        } });
      } else if (message.t === 'live' && message.thread_id === thread) {
        const { attempt_id, reply_id, position, position_superseded, input_through_node_id, input_operation_id, gap, deltas } = message;
        journal({ live: { attempt_id, reply_id, position, position_superseded, input_through_node_id, input_operation_id, gap,
          deltas: deltas?.length ?? 0, end: deltas?.length ? Math.max(...deltas.map(delta => delta.offset + (delta.text?.length ?? 0))) : undefined } });
      } else if ((message.t === 'attempt_end' || message.t === 'live_end') && message.thread_id === thread) {
        const { t: kind, attempt_id, reply_id, outcome, seq } = message;
        journal({ [kind]: { attempt_id, reply_id, outcome, seq } });
      }
    }
    const record = (path, source) => {
      const receipt = savedReceipt;
      if (!receipt || receipt.loader !== documentLoader || receipt.saved) return;
      const first = path.findIndex(node => receipt.userId ? node.node_id === receipt.userId : node.excerpt === receipt.text);
      const answer = first < 0 ? undefined : path.slice(first + 1).find(receipt.isAnswer);
      if (answer?.node_id && path[first].node_id) {
        const candidate = { user: path[first].node_id, answer: answer.node_id, path, source };
        if (receipt.userId) receipt.saved = candidate;
        else receipt.beforeAck ??= candidate; // Verify the observed user ID on acknowledgement.
      }
    };
    if (response.method === 'Network.webSocketFrameReceived' && message.t === 'result'
        && historyCalls.delete(key) && message.response?.ok) {
      const cut = message.response.result;
      for (const item of cut.items ?? []) if (item.node_id) savedItems.set(item.node_id, item);
      if (cut.change_cursor) tailCut = { revision: cut.revision, items: cut.items };
      record(cut.items, 'window');
    }
    if (response.method === 'Network.webSocketFrameReceived' && message.t === 'changed') {
      for (const { thread_id, history } of message.history ?? []) {
        if (thread_id === thread && history?.row?.node_id) savedItems.set(history.row.node_id, history.row);
        if (thread_id !== thread || !history || !tailCut || tailCut.revision !== history.base_revision
            || tailCut.items.at(-1)?.node_id !== history.predecessor_node_id) continue;
        tailCut = { revision: history.revision, items: [...tailCut.items, history.row] };
        record(tailCut.items, 'image');
      }
    }
    if (!admission) return;
    if (response.method === 'Network.webSocketFrameSent' && message.t === 'call'
        && message.command === admission.command && admission.matches(message.args)) {
      assert(!admission.call, `Duplicate ${admission.command} dispatch`);
      admission.call = { requestId, id: message.id, thread: message.args?.thread_id };
    } else if (response.method === 'Network.webSocketFrameReceived' && message.t === 'result'
        && admission.call?.requestId === requestId && admission.call.id === message.id) {
      admission.reply = message;
      if (admission.receipt && admission.receipt === savedReceipt) {
        const receipt = admission.receipt;
        receipt.userId = message.response?.result?.message_id;
        if (receipt.userId && receipt.beforeAck?.user === receipt.userId) receipt.saved = receipt.beforeAck;
        delete receipt.beforeAck;
      }
    }
  } finally { events.emit('change'); }
}, watchdog, () => events.emit('change'));

let failed = false;
let atFailure;
try {
  // Use the creation receipt, never discovery of an arbitrary browser tab.
  ({ sessionId } = await browser.attachStartupPage());
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  async function browserValue(expression, awaitPromise = false, uniqueContextId) {
    const response = await call('Runtime.evaluate', {
      expression, awaitPromise, returnByValue: true, uniqueContextId,
    });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  }
  const evaluate = (fn, ...args) => browserValue(`(${fn})(...${JSON.stringify(args)})`);
  function observeDom(predicate, observe) {
    return new Promise(resolve => {
      const names = ['focusin', 'input', 'scroll', 'resize', 'hashchange', 'transitionend'];
      const observer = new MutationObserver(check);
      let reportScheduled = false;
      function check() {
        const result = predicate();
        if (result) {
          observer.disconnect();
          for (const name of names) removeEventListener(name, check, true);
          resolve(result);
        }
        // Sample outside this check, at most once per paint while waiting.
        if (observe && !reportScheduled) {
          try {
            requestAnimationFrame(() => {
              reportScheduled = false;
              try { observe(); } catch { /* Geometry and its transport are optional. */ }
            });
            reportScheduled = true;
          } catch { /* Scheduling is optional too. */ }
        }
      }
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      for (const name of names) addEventListener(name, check, true);
      check();
    });
  }
  const dom = (fn, ...args) => browserValue(`(${observeDom})(() => (${fn})(...${JSON.stringify(args)}))`, true);
  function reportScrollGeometry(observedPhase, newestLabel) {
    const view = document.querySelector('.convo .scroll');
    const text = view?.querySelector('.message-markdown p');
    const font = text && getComputedStyle(text);
    const jump = [...document.querySelectorAll('button')].find(button =>
      (button.getAttribute('aria-label') ?? button.innerText.trim()) === newestLabel);
    const box = view?.getBoundingClientRect();
    const hit = box && document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    globalThis.tailWitnessGeometry(JSON.stringify([observedPhase, {
      viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
      width: view?.clientWidth, height: view?.clientHeight, top: view?.scrollTop, extent: view?.scrollHeight,
      centerInView: !!(hit && view.contains(hit)), jump: !!jump,
      font: font?.fontFamily, lineHeight: font?.lineHeight, paragraphHeight: text?.getBoundingClientRect().height,
    }]));
  }
  const scrollDom = (fn, ...args) => browserValue(`(${observeDom})(() => (${fn})(...${JSON.stringify(args)}), () => (${reportScrollGeometry})(${JSON.stringify(phase)}, ${JSON.stringify(newestLabel)}))`, true);
  // The shared Message surface renders saved, pending, and streamed prose alike.
  // Use node identity only for publication, not to filter the rendered sequence.
  const readState = () => {
    const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
    return Array.from(document.querySelectorAll('.convo .msg')).filter(visible).map(row => {
      const header = row.querySelector('.message-sender')?.innerText.trim();
      const text = row.querySelector('.message-markdown')?.innerText.trim() ?? '';
      const node = row.closest('.conversation-row')?.dataset.node;
      return { header, text, node };
    });
  };
  const state = () => evaluate(readState);
  // Diagnostic only (#579): every mounted viewport slot in DOM order, message or not. The follow range counts
  // slots, so a slot that one view has and the other lacks moves which rows are mounted.
  const readSlots = () => Array.from(document.querySelectorAll('.convo .scroll [data-viewport-key]')).map(slot => ({
    key: slot.dataset.viewportKey,
    kind: slot.querySelector('.msg') ? 'message' : slot.dataset.workItemKey ? 'work' : slot.querySelector('[data-item-heading]') ? 'heading' : slot.className,
    node: slot.dataset.node,
    hidden: slot.hidden || slot.getClientRects().length === 0,
    height: Math.round(slot.getBoundingClientRect().height),
    text: (slot.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 60),
  }));
  const capture = async name => {
    if (!captures) return;
    const { data } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(captures, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const waitProse = (text, writing, node) => browserValue(`(${observeDom})(() =>
    (${readState})().find(row => row.node && (!${JSON.stringify(node ?? null)} || row.node === ${JSON.stringify(node ?? null)})
      && row.text === ${JSON.stringify(text)} && /\\bWriting\\b/.test(row.header ?? '') === ${writing}))`, true);
  // A row may leave the DOM only while it is outside the scrollport (windowed rows below a
  // detached reader); inside it, the same element must stay mounted with nonzero height.
  const watchProse = node => evaluate(id => {
    const selector = `.conversation-row[data-node="${CSS.escape(id)}"]`;
    const view = () => document.querySelector('.convo .scroll');
    const read = () => {
      const row = document.querySelector(selector);
      return row?.getClientRects().length ? row.getBoundingClientRect().height : 0;
    };
    let element = document.querySelector(selector), shown = false;
    const visible = () => {
      const box = element.getBoundingClientRect(), port = view().getBoundingClientRect();
      return box.bottom > port.top && box.top < port.bottom;
    };
    shown = visible();
    const witness = { initial: read(), absent: false, replaced: false, remountedOffscreen: 0 };
    const observer = new MutationObserver(() => {
      const now = document.querySelector(selector);
      if (now === element && element?.isConnected) {
        if (!read() && shown) witness.absent = true;
        shown = visible();
        return;
      }
      if (shown) { witness.absent ||= !now; witness.replaced = true; } else witness.remountedOffscreen++;
      element = now;
      if (element) shown = visible();
    });
    observer.observe(document.querySelector('.convo'), { subtree: true, childList: true, attributes: true, characterData: true });
    (window.tailWitness ??= {})[id] = { witness, observer, read };
    return witness.initial;
  }, node);
  const checkProse = (node, finish = false) => evaluate((id, done) => {
    const { witness, observer, read } = window.tailWitness[id];
    if (done) { observer.disconnect(); delete window.tailWitness[id]; }
    return { ...witness, height: read() };
  }, node, finish);
  const atNewest = () => {
    const view = document.querySelector('.convo .scroll');
    return !!view && view.scrollHeight - view.clientHeight - view.scrollTop <= 1;
  };
  // The first row intersecting the scrollport is the reading anchor; record its largest drift.
  const watchAnchor = () => evaluate(watchReadingAnchor);
  const checkAnchor = finish => evaluate(checkReadingAnchor, finish);

  // CDP sends a real pointer click at a point currently owned by the target.
  const hitTarget = (kind, text) => {
    const composer = document.querySelector('[data-conversation-composer]');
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
  };
  const waitTarget = (kind, text) => dom(hitTarget, kind, text);
  const click = async point => {
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  const observeAction = async (command, matches, action, receipt) => {
    const selected = { command, matches, receipt };
    admission = selected;
    try {
      await action();
      const reply = await eventValue(() => selected.reply);
      return { call: selected.call, reply };
    } finally {
      admission = undefined;
    }
  };
  const send = async (text, isAnswer) => {
    await click(await waitTarget('composer'));
    await dom(() => document.activeElement?.matches('[data-conversation-composer]'));
    await call('Input.insertText', { text });
    const point = await waitTarget('Send', text);
    const receipt = isAnswer ? { loader: documentLoader, text, isAnswer } : undefined;
    if (receipt) savedReceipt = receipt;
    const admitted = await observeAction('message.send', args => args?.text === text && args.thread_id === thread, () => click(point), receipt);
    return { ...admitted, receipt };
  };
  const fixture = async (path, method = 'GET') => {
    const response = await fetch(`${control}${path}`, { method, signal: watchdog });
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
    ], { cwd: scratch, env: coreEnv, signal: watchdog });
    const response = JSON.parse(stdout);
    assert.equal(response.ok, true, `Core rejected ${args.slice(0, 2).join(' ')}: ${JSON.stringify(response.error)}`);
    return response.result;
  };
  const history = () => owner('history', 'window', '--thread', thread, '--before', '64', '--after', '0');
  // Sample every frame: the row stays one element, never shrinks, and shows a committed
  // (non-Writing) state only with the whole text, which the saved prefix does not have.
  const watchCommit = (id, end) =>
    evaluate((id, end) => {
      const selector = `.conversation-row[data-node="${CSS.escape(id)}"]`;
      const witness = { writingHeight: 0, minHeight: Infinity, absent: 0, replaced: 0, committedPrefixFrames: 0, committed: false, inView: false };
      const element = document.querySelector(selector);
      const sample = () => {
        const row = document.querySelector(selector);
        if (!row || !row.getClientRects().length) { witness.absent++; return; }
        if (row !== element) witness.replaced++;
        const box = row.getBoundingClientRect(), port = document.querySelector('.convo .scroll').getBoundingClientRect();
        const writing = /\bWriting\b/.test(row.querySelector('.message-sender')?.innerText ?? '');
        const text = row.querySelector('.message-markdown')?.innerText.trim() ?? '';
        if (writing) witness.writingHeight = Math.max(witness.writingHeight, box.height);
        else {
          witness.committed = true;
          if (!text.endsWith(end)) witness.committedPrefixFrames++;
          witness.inView ||= box.bottom > port.top && box.top < port.bottom;
        }
        witness.minHeight = Math.min(witness.minHeight, box.height);
      };
      const frame = () => { sample(); if (window.tailCommit) requestAnimationFrame(frame); };
      const observer = new MutationObserver(sample);
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      window.tailCommit = { witness, element, sample, stop: () => { observer.disconnect(); delete window.tailCommit; } };
      sample();
      requestAnimationFrame(frame);
    }, id, end);
  const commitWitness = () => evaluate(() => { const { witness, stop } = window.tailCommit; stop(); return witness; });
  const observeReload = async (observe, checkLeaving) => {
    assert(documentFrame && documentLoader, 'reload must start from an observed main document');
    const ticket = { frame: documentFrame, leaving: documentLoader, loaded: new Set(), world: `tail-reload-${++reloadSequence}` };
    reload = ticket;
    try {
      // CDP checks the old loader at dispatch. The ticket latches the new
      // main-frame commit and load even if either precedes the command reply.
      await call('Page.reload', { loaderId: ticket.leaving });
      await eventValue(() => ticket.loader && ticket.loaded.has(ticket.loader));
      checkLeaving?.(ticket.leavingJournalSeq);
      // Bind evaluation to this document's world, never the ambient default
      // context or a numeric context ID that a new renderer can reuse.
      const { executionContextId } = await call('Page.createIsolatedWorld', { frameId: ticket.frame, worldName: ticket.world });
      const context = await eventValue(() => ticket.context?.id === executionContextId && ticket.context);
      assert(context.uniqueId, 'reload world must have a unique execution context ID');
      const result = await observe(context.uniqueId);
      browser.check();
      return result;
    } finally {
      reload = undefined;
    }
  };
  // Observe the product's selected-Thread reads or committed append. The send receipt
  // identifies the exact user node; the fixture answer is unique per scenario.
  async function savedPath(receipt) {
    assert(receipt.userId, 'send receipt must name the saved user node');
    try {
      return await eventValue(() => {
        assert.equal(savedReceipt, receipt, 'selected document changed before the saved History receipt');
        return receipt.saved;
      });
    } finally {
      if (savedReceipt === receipt) savedReceipt = undefined;
    }
  }
  const waitPublished = (user, answer, uniqueContextId) => browserValue(`(${observeDom})(() => {
    const view = (${readState})();
    const [user, answer] = ${JSON.stringify([user, answer])};
    const first = view.findIndex(row => row.node === user.node && row.text === user.text);
    const last = view.findIndex(row => row.node === answer.node && row.text === answer.text);
    return first >= 0 && first < last && { view, slots: (${readSlots})() };
  })`, true, uniqueContextId);
  const rendered = view => view.map(({ header, text }) => ({ header, text }));
  await call('Page.enable');
  await call('Runtime.enable');
  void call('Runtime.addBinding', { name: 'tailWitnessGeometry' }).catch(() => {});
  await call('Network.enable');
  await call('Page.setLifecycleEventsEnabled', { enabled: true });
  // Keep the native socket and protocol; only close it when the reconnect scenario asks.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        window.closeTailWitnessSocket = () => this.close();
      }
    };
  ` });
  enter('load Studio and receive owner Hello');
  const { errorText, loaderId } = await call('Page.navigate', { url: origin });
  assert(!errorText, errorText);
  const status = await eventValue(() => documentStatuses.get(loaderId));
  assert.equal(status, 200, 'Studio must serve an embedded frontend');
  await eventValue(() => ownerReady);
  const newThread = await waitTarget('New thread');
  enter('create a Thread and open its composer');
  const created = await observeAction('thread.create', () => true, () => click(newThread));
  assert.equal(created.reply.response?.ok, true, 'Core must acknowledge New Thread');
  thread = created.reply.response?.result?.thread_id;
  assert(thread, 'New Thread receipt must identify the Thread');
  try {
    await dom(id => location.hash === `#/conversation/${encodeURIComponent(id)}` && !!document.querySelector('[data-conversation-composer]'), thread);
  } catch (error) {
    if (!watchdog.aborted) console.error(await evaluate(() => document.body.innerText.slice(0, 1600)));
    throw error;
  }
  let idleAnswer;
  const toolPreviewRepro = mode === '--tool-preview-repro';
  if (toolPreviewRepro) {
    enter('stream: seed enough saved History to scroll');
    const seed = await send('e2e scroll seed', node => node.excerpt?.includes('Scroll fixture paragraph'));
    assert.equal(seed.reply.response?.ok, true, 'Core must acknowledge the scroll seed');
    const saved = await savedPath(seed.receipt);
    await browserValue(`(${observeDom})(() => (${readState})().some(row => row.node === ${JSON.stringify(saved.answer)}
      && row.text.includes('Scroll fixture paragraph')) && (${atNewest})())`, true);
  }
  for (const scenario of toolPreviewRepro ? ['stream'] : ['idle', 'queued', 'shell', 'reconnect', 'compact', 'scroll', 'stream']) {
    enter(`${scenario}: prepare and send`);
    const message = `e2e ${scenario} send`;
    const answer = `e2e ${scenario} answer`;
    const busy = scenario !== 'idle' && scenario !== 'stream';
    let trimmed;
    if (scenario === 'scroll') {
      enter('scroll: send and acknowledge seed');
      const seed = await send('e2e scroll seed', node => node.excerpt?.includes('Scroll fixture paragraph'));
      assert.equal(seed.reply.response?.ok, true, 'Core must acknowledge the scroll seed');
      enter('scroll: receive saved seed History');
      const saved = await savedPath(seed.receipt);
      enter('scroll: reload and render the exact saved seed');
      await observeReload(uniqueContextId => browserValue(`(${observeDom})(() => {
        const answer = ${JSON.stringify(saved.answer)};
        return (${readState})().some(row => row.node === answer && row.text.includes('Scroll fixture paragraph'));
      })`, true, uniqueContextId));
    }
    if (busy) {
      enter(`${scenario}: send and acknowledge fixture start`);
      const start = await send(`e2e ${scenario} start`);
      assert.equal(start.reply.response?.ok, true, `${scenario}: Core must acknowledge the fixture start`);
      enter(`${scenario}: wait for held provider request`);
      await fixture(`/wait-entered/${scenario}`);
    }
    enter(`${scenario}: send and acknowledge input`);
    const { call: sent, reply, receipt } = await send(message, node => node.excerpt === answer);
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
        await eventValue(() => replacing.closed && replacing.hello);
        assert.equal(await evaluate(() => performance.timeOrigin), documentStart);
        replacing = undefined;
      } else if (scenario === 'compact') {
        assert(idleAnswer, 'compaction needs the earlier saved answer on the selected path');
        trimmed = idleAnswer;
        const request = await owner('compact', '--thread', thread, '--trim', '--to', trimmed);
        assert.equal(request.status, 'queued', 'Core must queue the trim while the send is held');
      } else if (scenario === 'scroll') {
        enter('scroll: wait for wheel target and enough scroll offset');
        const wheel = await scrollDom(() => {
          const view = document.querySelector('.convo .scroll');
          if (!view || view.scrollTop <= view.clientHeight) return false;
          const box = view.getBoundingClientRect();
          const x = box.left + box.width / 2, y = box.top + box.height / 2;
          return view.contains(document.elementFromPoint(x, y)) && { x, y, deltaX: 0, deltaY: -view.scrollTop };
        });
        enter('scroll: dispatch wheel');
        diagnostic(`wheel ${JSON.stringify(wheel)}`);
        await call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...wheel });
        enter('scroll: wait for clickable Jump control');
        await scrollDom(hitTarget, newestLabel);
        enter('scroll: wait for distance from tail to exceed viewport height');
        await scrollDom(() => {
          const view = document.querySelector('.convo .scroll');
          return view.scrollHeight - view.clientHeight - view.scrollTop > view.clientHeight;
        });
      }
      assert.deepEqual(await fixture(`/entered/${scenario}`), { entered: true, released: false });
    } else if (scenario === 'stream') {
      await fixture('/wait-entered/stream');
      enter('stream: see the partial answer marked Writing');
      await browserValue(`(${observeDom})(() => (${readState})().some(row => row.text === 'e2e stream' && /\\bWriting\\b/.test(row.header ?? '')))`, true);
      assert.deepEqual(await fixture('/entered/stream'), { entered: true, released: false });
      assert(!(await history()).items.some(item => ['e2e stream', answer].includes(item.excerpt)),
        'the visible preview must not be a saved answer');
      await eventValue(() => historyCalls.size === 0 && tailCut?.items.some(row => row.node_id === receipt.userId));
      console.log('stream: provisional answer and its saved input visible while completion held');
    }
    if (scenario === 'scroll') {
      // Keep completion held until Jump has taken effect. Releasing it earlier
      // can move the button between hit-testing and the native pointer events.
      enter(`scroll: activate ${newestLabel}`);
      await click(await scrollDom(hitTarget, newestLabel));
      enter('scroll: observe return to the newest');
      await scrollDom(newestLabel => {
        const view = document.querySelector('.convo .scroll');
        const jump = [...document.querySelectorAll('button')].some(button =>
          (button.getAttribute('aria-label') ?? button.innerText.trim()) === newestLabel);
        return !!view && !jump && view.scrollHeight - view.clientHeight - view.scrollTop <= 1;
      }, newestLabel);
    }
    let commentary;
    const grownCommentary = 'e2e stream\n\nCommentary continues before the tool.';
    if (toolPreviewRepro) {
      commentary = (await waitProse('e2e stream', true)).node;
      assert(await watchProse(commentary) > 0);
      assert(await evaluate(atNewest), 'commentary must stream into the bottom-pinned view');
      await capture('01-commentary-writing');
    }
    const releaseMark = { n: journalSeq, at: performance.now() };
    recordAdoptionRows = scenario === 'stream' && !toolPreviewRepro;
    if (scenario !== 'idle') {
      enter(`${scenario}: release held completion`);
      await fixture(`/release/${scenario}`, 'POST');
    }
    if (toolPreviewRepro) {
      enter('stream: see the admitted commentary grow in place');
      await fixture('/wait-entered/grow');
      await waitProse(grownCommentary, true, commentary);
      const growth = await checkProse(commentary);
      assert(!growth.absent && !growth.replaced && growth.height > growth.initial, 'the same Writing row must grow');
      await capture('02-commentary-grown');
      await fixture('/release/grow', 'POST');
      enter('stream: see committed commentary in place alongside the tool');
      await fixture('/wait-entered/shell');
      await waitProse(grownCommentary, false, commentary);
      const saved = await checkProse(commentary);
      assert(!saved.absent && !saved.replaced && saved.height + 1 >= growth.height, 'committing commentary must not remove or shrink its row');
      assert((await history()).items.some(item => item.node_id === commentary && item.excerpt === grownCommentary),
        'Core must commit the displayed commentary under its reserved node ID');
      await capture('03-commentary-committed');
      enter('stream: scroll up so the reply arrives below a detached reading anchor');
      const { target, ...wheel } = await scrollDom(() => {
        const view = document.querySelector('.convo .scroll');
        if (!view || view.scrollTop < view.clientHeight) return false;
        const box = view.getBoundingClientRect();
        const x = box.left + box.width / 2, y = box.top + box.height / 2;
        const deltaY = -Math.round(view.clientHeight / 2);
        return view.contains(document.elementFromPoint(x, y)) && { x, y, deltaX: 0, deltaY, target: view.scrollTop + deltaY };
      });
      await call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...wheel });
      // Settled means observable state, not elapsed frames: the reader is detached (Jump shown)
      // and the wheel's whole delta has been applied, so the named anchor row is where the gesture put it.
      await scrollDom(hitTarget, newestLabel);
      await scrollDom(end => {
        const view = document.querySelector('.convo .scroll');
        return !!view && Math.abs(view.scrollTop - end) <= 1 && view.scrollHeight - view.clientHeight - view.scrollTop > 1;
      }, target);
      const anchor = await watchAnchor();
      diagnostic(`anchor ${JSON.stringify(anchor)}`);
      await capture('04-detached');
      await fixture('/release/shell', 'POST');
      enter('stream: see the next attempt stream into a separate reply row while detached');
      await fixture('/wait-entered/reply');
      const reply = (await waitProse('e2e stream', true)).node;
      assert.notEqual(reply, commentary);
      assert(await watchProse(reply) > 0);
      await capture('05-reply-writing-detached');
      await fixture('/release/reply', 'POST');
      await fixture('/wait-entered/reply-grow');
      await waitProse(answer, true, reply);
      await capture('06-reply-grown-detached');
      await fixture('/release/reply-grow', 'POST');
      await waitProse(answer, false, reply);
      const held = await checkAnchor(true);
      assert(!held.lost && held.drift <= 1, `the detached reading anchor must not move: ${JSON.stringify(held)}`);
      assert(!(await evaluate(atNewest)) && await evaluate(hitTarget, newestLabel), 'the reader must stay detached');
      await capture('07-reply-committed-detached');
      enter('stream: return to the newest');
      await click(await scrollDom(hitTarget, newestLabel));
      await scrollDom(atNewest);
      await waitProse(answer, false, reply);
      const replySlot = await checkProse(reply, true), commentarySlot = await checkProse(commentary, true);
      diagnostic(`slots reply ${JSON.stringify(replySlot)} commentary ${JSON.stringify(commentarySlot)} anchor ${JSON.stringify(held)}`);
      assert(!replySlot.absent && !replySlot.replaced, `the reply row must stay one DOM element with no absence frame while in view: ${JSON.stringify(replySlot)}`);
      assert(!commentarySlot.absent && !commentarySlot.replaced, `commentary must stay one DOM element through tool and reply while in view: ${JSON.stringify(commentarySlot)}`);
      await capture('08-newest');
      console.log('TAIL_IN_PLACE_OK: commentary grows and commits in one DOM element through the tool; the reply grows and commits below a detached anchor that did not move; no row left or was replaced while in view');
    }
    enter(`${scenario}: receive saved History`);
    const saved = await savedPath(receipt);
    if (scenario === 'idle') idleAnswer = saved.answer;
    if (trimmed) assert(!saved.path.some(item => item.node_id === trimmed), 'compaction must remove the selected prefix');
    const published = uniqueContextId => waitPublished({ node: saved.user, text: message }, { node: saved.answer, text: answer }, uniqueContextId);
    enter(`${scenario}: render exact saved nodes live`);
    const { view: live, slots: liveSlots } = await published();
    const checkLeaving = scenario === 'stream' && !toolPreviewRepro ? end => {
      try {
        checkAdoptionJournal(historyJournal, releaseMark.n, end, saved);
      } catch (error) {
        printJournal(releaseMark, end);
        throw error;
      }
    } : undefined;
    if (checkLeaving) {
      assert.equal(saved.source, 'image', 'the held send must adopt from the committed History image');
    }
    enter(`${scenario}: reload and render the same saved nodes`);
    const { view: reloaded, slots: reloadedSlots } = await observeReload(published, checkLeaving);
    assert.deepEqual(rendered(live), rendered(reloaded), `visible live conversation sequence differs from fresh reload; mounted slots live ${JSON.stringify(liveSlots)} reload ${JSON.stringify(reloadedSlots)}`);
    console.log(`${scenario}: fresh reload contains the saved send and answer; live matches`);
  }
  if (toolPreviewRepro) {
    enter('kept: stream a reply and hold it after its first delta');
    const { call: sent, reply: keptReply } = await send('e2e kept send');
    assert.equal(keptReply.response?.ok, true, 'Core must acknowledge the kept send');
    await fixture('/wait-entered/kept');
    const kept = (await waitProse('e2e kept', true)).node;
    await capture('09-kept-writing');
    // Sample every frame. Frames without the row between the socket drop and the new reader's
    // first paint are counted (#489: the pane is unmounted while the owner is away); once the
    // new reader shows the row, it must keep its text and element until the node commits.
    await evaluate(id => {
      const selector = `.conversation-row[data-node="${CSS.escape(id)}"]`;
      const witness = { outageFrames: 0, shownAgain: false, absentAfter: 0, replacedAfter: 0, texts: [], writingHeight: 0, committedMinHeight: Infinity, committedInView: false };
      let element;
      const sample = () => {
        const row = document.querySelector(selector);
        const text = row?.getClientRects().length ? row.querySelector('.message-markdown')?.innerText.trim() ?? '' : '';
        if (witness.shownAgain && text) {
          const box = row.getBoundingClientRect(), port = document.querySelector('.convo .scroll').getBoundingClientRect();
          if (text === 'e2e kept') witness.writingHeight = box.height;
          else {
            witness.committedMinHeight = Math.min(witness.committedMinHeight, box.height);
            witness.committedInView ||= box.top >= port.top && box.bottom <= port.bottom;
          }
        }
        if (!window.tailKept?.reconnected) {
          if (!text) witness.outageFrames++;
        } else if (!witness.shownAgain) {
          if (!text) witness.outageFrames++;
          else { witness.shownAgain = true; element = row; }
        } else {
          if (!text) witness.absentAfter++;
          if (row && row !== element) { witness.replacedAfter++; element = row; }
        }
        if (text && witness.texts.at(-1) !== text) witness.texts.push(text);
      };
      const frame = () => { sample(); if (window.tailKept) requestAnimationFrame(frame); };
      const observer = new MutationObserver(sample);
      observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      window.tailKept = { witness, stop: () => { observer.disconnect(); delete window.tailKept; } };
      requestAnimationFrame(frame);
    }, kept);
    enter('kept: drop and reopen the owner socket while the reply is held');
    replacing = { previous: sent.requestId };
    const documentStart = await evaluate(() => performance.timeOrigin);
    await evaluate(() => window.closeTailWitnessSocket());
    await eventValue(() => replacing.closed && replacing.hello);
    assert.equal(await evaluate(() => performance.timeOrigin), documentStart, 'the reconnect must keep the document');
    replacing = undefined;
    await evaluate(() => { window.tailKept.reconnected = true; });
    enter('kept: see the kept text in the new reader before the node commits');
    await waitProse('e2e kept', true, kept);
    assert.deepEqual(await fixture('/entered/kept'), { entered: true, released: false }, 'the reply must still be held by the provider');
    assert(!(await history()).items.some(item => item.node_id === kept), 'the kept row must not be a saved node yet');
    await capture('10-kept-after-reconnect');
    enter('kept: release the reply and see its committed node replace the row in place');
    await fixture('/release/kept', 'POST');
    await waitProse('e2e kept answer', false, kept);
    const keptWitness = await evaluate(() => { const { witness, stop } = window.tailKept; stop(); return witness; });
    diagnostic(`kept ${JSON.stringify(keptWitness)}`);
    assert(keptWitness.shownAgain, 'the new reader must show the kept row');
    assert.equal(keptWitness.absentAfter, 0, `the kept row must not leave the new reader before its commit: ${JSON.stringify(keptWitness)}`);
    assert.equal(keptWitness.replacedAfter, 0, `the committed node must replace the kept row in place: ${JSON.stringify(keptWitness)}`);
    assert.deepEqual(keptWitness.texts, ['e2e kept', 'e2e kept answer'], 'the row shows only the kept text, then the committed text');
    assert(keptWitness.committedInView, `the final reply must commit in view: ${JSON.stringify(keptWitness)}`);
    assert(keptWitness.committedMinHeight + 1 >= keptWitness.writingHeight, `committing the final reply in view must not shrink its row: ${JSON.stringify(keptWitness)}`);
    assert((await history()).items.some(item => item.node_id === kept && item.excerpt === 'e2e kept answer'),
      'Core must commit the reply under the kept row\'s node ID');
    await capture('11-kept-committed');
    console.log(`KEPT_ACROSS_RECONNECT_OK: the new reader shows the kept text under node ${kept} until that node commits in place (outage frames before the new reader: ${keptWitness.outageFrames}, #489)`);

    enter('long: stream a reply longer than its saved prefix and hold it');
    const { reply: longSent } = await send('e2e long send');
    assert.equal(longSent.response?.ok, true, 'Core must acknowledge the long send');
    await fixture('/wait-entered/long');
    const long = await browserValue(`(${observeDom})(() => (${readState})().find(row => row.node && /\\bWriting\\b/.test(row.header ?? '')
      && row.text.startsWith('e2e long ') && row.text.endsWith('LONG_END'))?.node)`, true);
    await capture('12-long-writing');
    await watchCommit(long, 'LONG_END');
    enter('long: release the reply and see the committed row only after its body is hydrated');
    await fixture('/release/long', 'POST');
    await browserValue(`(${observeDom})(() => (${readState})().some(row => row.node === ${JSON.stringify(long)}
      && !/\\bWriting\\b/.test(row.header ?? '') && row.text.endsWith('LONG_END')))`, true);
    const saved = savedItems.get(long);
    const longWitness = await commitWitness();
    diagnostic(`long ${JSON.stringify({ ...longWitness, savedPrefix: saved?.items?.map(item => ({ kind: item.kind, chars: item.text?.length, complete: item.text_complete })), bodyRead: bodyReads.has(long) })}`);
    assert(saved?.items?.some(item => item.kind === 'text' && item.text_complete === false), 'History must save only a prefix of the long reply');
    assert(bodyReads.has(long), 'the page must hydrate the long reply through its same-ID body read');
    assert.equal(longWitness.absent, 0, `the long row must stay shown: ${JSON.stringify(longWitness)}`);
    assert.equal(longWitness.replaced, 0, `the committed node must replace the long row in place: ${JSON.stringify(longWitness)}`);
    assert.equal(longWitness.committedPrefixFrames, 0, `the committed row must not show the saved prefix: ${JSON.stringify(longWitness)}`);
    assert(longWitness.committed && longWitness.inView, `the long reply must commit in view: ${JSON.stringify(longWitness)}`);
    assert(longWitness.minHeight + 1 >= longWitness.writingHeight, `committing the long reply must not shrink its row: ${JSON.stringify(longWitness)}`);
    await capture('13-long-committed');
    console.log(`LONG_REPLY_HYDRATED_OK: the reply longer than its saved prefix stays one row with no shrink and shows committed only with the hydrated body (node ${long})`);

    enter('mixed: stream commentary longer than its saved prefix beside a tool call and hold it');
    const { reply: mixedSent } = await send('e2e mixed send');
    assert.equal(mixedSent.response?.ok, true, 'Core must acknowledge the mixed send');
    await fixture('/wait-entered/mixed');
    const mixed = await browserValue(`(${observeDom})(() => (${readState})().find(row => row.node && /\\bWriting\\b/.test(row.header ?? '')
      && row.text.startsWith('e2e mixed ') && row.text.endsWith('MIXED_END'))?.node)`, true);
    await watchCommit(mixed, 'MIXED_END');
    await capture('14-mixed-writing');
    enter('mixed: release the response and see the commentary committed in place with its tool mounted after it');
    await fixture('/release/mixed', 'POST');
    // One read-only boundary sample: the original commentary element is committed, intersects the
    // viewport, holds the whole fixture text, and is followed by a mounted work disclosure.
    // Continuity ends at that sample.
    const mixedWitness = await browserValue(`(${observeDom})(() => {
      const commit = window.tailCommit, row = commit?.element;
      if (!row?.isConnected) return undefined;
      const writing = /\\bWriting\\b/.test(row.querySelector('.message-sender')?.innerText ?? '');
      const text = row.querySelector('.message-markdown')?.innerText.trim() ?? '';
      const box = row.getBoundingClientRect(), port = document.querySelector('.convo .scroll').getBoundingClientRect();
      const inView = box.bottom > port.top && box.top < port.bottom;
      const rows = [...document.querySelectorAll('.conversation-row:not(.answer-container)')];
      const control = rows[rows.indexOf(row) + 1]?.querySelector('details > summary');
      if (writing || !inView || text.replace(/\s+/g, ' ') !== ${JSON.stringify(MIXED_TEXT)} || !control) return undefined;
      commit.sample();
      const witness = { ...commit.witness, boundaryInView: inView };
      commit.stop();
      // The action uses this same control; it is never looked up again.
      window.tailMixedControl = control;
      return witness;
    })`, true);
    await capture('15-mixed-committed');
    diagnostic(`mixed ${JSON.stringify({ ...mixedWitness, savedItems: savedItems.get(mixed)?.items?.map(item => ({ kind: item.kind, chars: item.text?.length, complete: item.text_complete })) })}`);
    assert.equal(mixedWitness.absent, 0, `the commentary row must stay shown: ${JSON.stringify(mixedWitness)}`);
    assert.equal(mixedWitness.replaced, 0, `the committed node must replace the commentary row in place: ${JSON.stringify(mixedWitness)}`);
    assert.equal(mixedWitness.committedPrefixFrames, 0, `the committed row must not show the saved prefix: ${JSON.stringify(mixedWitness)}`);
    assert(mixedWitness.minHeight + 1 >= mixedWitness.writingHeight, `committing the commentary must not shrink its row: ${JSON.stringify(mixedWitness)}`);
    enter('mixed: open the disclosure after the commentary and see the fixture command');
    const control = await evaluate(() => {
      const control = window.tailMixedControl;
      const box = control?.isConnected ? control.getBoundingClientRect() : undefined;
      if (!box?.width || !box.height) return undefined;
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      return control.contains(document.elementFromPoint(x, y)) ? { x, y } : undefined;
    });
    assert(control, 'the disclosure control found at the commit boundary must still be mounted and hit');
    await click(control);
    await browserValue(`(${observeDom})(() => {
      const control = window.tailMixedControl, details = control?.parentElement;
      return !!details?.open && [...details.children].some(child => child !== control && child.innerText.includes('echo e2e-mixed-tool'));
    })`, true);
    await capture('16-mixed-tool-open');
    console.log(`MIXED_COMMENTARY_KEPT_OK: long commentary stays one row with no shrink and commits in view with its whole text; the disclosure after it shows the response's own command (node ${mixed})`);
  }
} catch (error) {
  failed = true;
  try { atFailure = browser.status(); } catch { /* Preserve the original error. */ }
  diagnostic(`failed in ${phase}${lastObservation ? `; last observation ${lastObservation}` : ''}`);
  throw new Error(`Tail witness failed while waiting to ${phase}: ${error.message}`, { cause: error });
} finally {
  try {
    const { outcome, tail, stderrComplete } = await browser.close();
    if (failed || !stderrComplete) {
      const fragment = origin.slice(origin.indexOf('#') + 1);
      diagnostic(`Chrome exit status: ${outcome}${atFailure === undefined ? "" : ` (when failure was detected: ${atFailure})`}\nChrome stderr tail${stderrComplete ? "" : " (incomplete)"}:\n${(origin.includes('#') && fragment ? tail.replaceAll(fragment, '[redacted]') : tail) || '(empty)'}`);
    }
    if (!stderrComplete) throw new Error('Chrome did not exit and drain before the run watchdog');
  } catch (error) {
    if (!failed) throw error;
  }
}
