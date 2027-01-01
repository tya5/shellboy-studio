// Real sandboxed App frame on a synthetic owner. From web/: node designs/console/test/browser/screen-context.mjs CHROME PROFILE FRAME_PNG
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';
import { releaseVersions } from '../../../../release-versions.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [chrome, profile, output] = process.argv.slice(2);
assert(chrome && profile && output);
mkdirSync(profile, { recursive: true });
const api = readFileSync(resolve('../src/apps/api.js'), 'utf8');
const css = readFileSync(resolve('designs/console/system/tokens/console.css'), 'utf8') + readFileSync(resolve('../src/apps/ui.css'), 'utf8');
const app = subscribe => `<!doctype html><meta charset=utf-8><link rel=stylesheet href=/_shellboy/ui.css><script src=/_shellboy/api.js></script>
<body style="padding:8px 12px">${subscribe ? '<label>App draft <input id=draft autocomplete=off></label>' : ''}
<h1 class=sb-group-label>On screen</h1><strong id=title></strong><p id=status></p>
<script>
const send = (packet) => parent.postMessage({screenWitness:packet}, '*');
${subscribe ? `const documentId = location.pathname;
const loadId = crypto.randomUUID();
const draft = document.querySelector('#draft');
draft.addEventListener('focus', () => send({page:'draft-focus'}));
const subscribe = () => shellboy.screen.onChange(screen => {
  title.textContent = screen.title || screen.state;
  const count = screen.awaiting;
  status.textContent = [screen.status, screen.attention === 'awaiting' && count ? 'Awaiting you: ' + count.count + (count.exact ? '' : '+') : null].filter(Boolean).join(' / ');
  send({page:'demo', document:documentId, screen});
});
let stop = subscribe();
addEventListener('message', event => {
  if (event.source !== parent || !event.data?.sampleScreen) return;
  // A new subscription reads the live projection, not a value cached before the DOM cut.
  stop();
  if (event.data.throwing) shellboy.screen.onChange(() => { throw new Error('Subscriber failed'); });
  const sample = shellboy.screen.onChange(screen => {
    sample();
    const { x, y, width, height } = draft.getBoundingClientRect();
    send({page:'demo', document:documentId, sample:true, screen, loadId, draft:draft.value, field:{x,y,width,height}});
  });
  stop = subscribe();
});` : `addEventListener('message', event => { if (event.data?.type === 'screen') send({page:'quiet', screen:event.data}); }); send({page:'quiet'});`}
</script>`;
const server = await createServer({ configFile: false, define: releaseVersions, optimizeDeps: { noDiscovery: true, include: [] },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'screen-witness', enforce: 'pre', resolveId(id) { if (id === '/screen-witness.tsx') return join(here, 'screen-context.tsx'); },
    configureServer(s) { s.middlewares.use(async (req, res, next) => {
      const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
      if (req.url === '/_shellboy/api.js') return send('text/javascript', api);
      if (req.url === '/_shellboy/ui.css') return send('text/css', css);
      if (/^\/a\/[a-f0-9]{32}\/index\.html$/.test(req.url)) return send('text/html', app(!req.url.startsWith('/a/' + 'b'.repeat(32))));
      if (!['/witness', '/witness?compact'].includes(req.url)) return next();
      send('text/html', await s.transformIndexHtml(req.url, '<!doctype html><meta charset=utf-8><div id=app></div><script type=module src=/screen-witness.tsx></script>'));
    }); } }] });
let browser;
try {
  await server.listen();
  browser = launchChrome(chrome, profile, event => { if (event.method === 'Runtime.exceptionThrown') console.error(event.params.exceptionDetails); }, AbortSignal.timeout(25_000));
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }).catch(error => { throw new Error(`Browser publication: ${expression}`, { cause: error }); });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const predicate = (state, id, extra = 'true') => `event => event.page === 'demo' && !event.sample && event.screen?.state === ${JSON.stringify(state)} && event.screen.thread_id === ${id === undefined ? 'undefined' : JSON.stringify(id)} && (${extra})`;
  const screenAfter = (action, state, id, extra) => evaluate(`(() => {
    const published = witness.visible(${predicate(state, id, extra)}, witness.events.length);
    ${action}; return published;
  })()`);
  const dom = expression => evaluate(`witness.dom(() => ${expression}).then(() => true)`);
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `window.witnessReady = new Promise(resolve => window.addEventListener('screen-witness-ready', () => resolve(true), { once: true }));` });
  await call('Emulation.setDeviceMetricsOverride', { width: 1700, height: 850, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness` });
  await evaluate('window.witnessReady');
  const opening = await evaluate(`witness.visible(${predicate('opening', 'lead')})`);
  assert.deepEqual(opening.screen, { state: 'opening', thread_id: 'lead' });
  const first = await screenAfter(`witness.admit('lead')`, 'ready', 'lead');
  assert.deepEqual(first.screen.awaiting, { count: 0, exact: true });
  const tab = `[...document.querySelectorAll('[role=tab]')].find(tab => tab.textContent.includes('Review query path'))`;
  await dom(tab);
  await screenAfter(`${tab}.click()`, 'opening', 'broken');
  const unknown = await screenAfter(`witness.admit('broken')`, 'ready', 'broken');
  assert.equal('awaiting' in unknown.screen, false);
  const changed = await screenAfter('witness.change()', 'ready', 'broken', 'event.screen.awaiting?.count === 2');
  assert.deepEqual(changed.screen, { state: 'ready', thread_id: 'broken', title: 'Review query path', status: 'running', attention: 'awaiting', awaiting: { count: 2, exact: false } });
  await evaluate(`witness.visible(event => event.page === 'quiet')`);
  assert(await evaluate(`!witness.events.some(event => event.page === 'quiet' && event.screen)`));
  await evaluate('document.fonts.ready.then(() => true)');
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, Buffer.from(shot.data, 'base64'));

  const right = `document.querySelector('a[href="#/conversation/lead"]')?.closest('[data-thread-row]')?.querySelector('button[aria-haspopup=menu]')`;
  const menuItem = `[...document.querySelectorAll('[role=menuitem]')].find(row => row.textContent.trim() === 'Open to the right')`;
  const paneCount = count => `document.querySelectorAll('[data-conversation-thread]').length === ${count}`;
  await dom(right);
  await evaluate(`${right}.click()`);
  await dom(menuItem);
  await evaluate(`${menuItem}.click()`);
  await dom(paneCount(2));
  assert.equal((await evaluate('witness.sample()')).screen.thread_id, 'lead');
  const focused = await screenAfter(`document.querySelector('[data-conversation-thread="broken"]').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}))`, 'ready', 'broken');
  const beforeFold = await evaluate('witness.events.length');
  await call('Emulation.setDeviceMetricsOverride', { width: 970, height: 640, deviceScaleFactor: 1, mobile: false });
  await dom(paneCount(1));
  await call('Emulation.setDeviceMetricsOverride', { width: 1700, height: 850, deviceScaleFactor: 1, mobile: false });
  await dom(paneCount(2));
  const enrolled = await screenAfter('witness.enroll()', 'none');
  assert.equal(enrolled.document, focused.document);
  assert.deepEqual(enrolled.screen, { state: 'none' });
  // This later value reached the same listener and cannot overtake earlier values on its port.
  const folded = await evaluate(`witness.events.slice(${beforeFold}).filter(event => event.page === 'demo' && event.screen)`);
  assert.deepEqual(folded.at(-1), enrolled);
  for (const event of folded.slice(0, -1)) assert.deepEqual(event, focused);
  const local = await screenAfter('witness.local()', 'ready', 'broken');
  await screenAfter('witness.drop()', 'unavailable', 'broken');
  const reconnected = await screenAfter('witness.reconnect()', 'ready', 'broken', `event.document !== ${JSON.stringify(local.document)}`);
  assert.deepEqual((await screenAfter('witness.deleteCurrent()', 'unavailable', 'broken')).screen, { state: 'unavailable', thread_id: 'broken' });
  assert(await evaluate(`!!document.querySelector('[data-conversation-thread="broken"]')`));
  const heldLink = `[...document.querySelectorAll('[role=tab]')].find(tab => tab.textContent.includes('Wait for the nightly build'))`;
  await dom(heldLink);
  const [, old] = await evaluate(`(() => {
    const opening = witness.visible(${predicate('opening', 'hold')}, witness.events.length);
    const read = witness.holdRead('hold');
    ${heldLink}.click();
    return Promise.all([opening, read]);
  })()`);
  await evaluate(`window.admission = witness.holdRead('hold'); witness.successor()`);
  const next = await evaluate(`witness.visible(event => event.page === 'demo' && event.document > ${JSON.stringify(reconnected.document)})`);
  const successorTab = `[...document.querySelectorAll('[role=tab]')].find(tab => tab.textContent.includes('Replacement review'))`;
  await dom(successorTab);
  await evaluate(`${successorTab}.click()`);
  const newFrame = await evaluate(`witness.visible(${predicate('opening', 'hold', `event.document === ${JSON.stringify(next.document)}`)})`);
  const newRead = await evaluate('window.admission');
  assert.notEqual(newRead, old);
  await evaluate(`witness.answer(${old}, 'hold', 'Old owner')`);
  const held = await evaluate('witness.sample()');
  assert.equal(held.document, newFrame.document);
  assert.deepEqual(held.screen, { state: 'opening', thread_id: 'hold' });
  assert(await evaluate(`!witness.events.some(event => event.document === ${JSON.stringify(newFrame.document)} && event.screen?.state === 'ready' && event.screen.thread_id === 'hold')`));
  const ready = await screenAfter(`witness.answer(${newRead}, 'hold', 'New owner')`, 'ready', 'hold');
  assert.equal(ready.document, newFrame.document);
  assert.equal(ready.screen.title, 'Replacement review');
  const survivor = await evaluate('witness.sample(true)');
  assert.equal(survivor.document, ready.document);
  assert.deepEqual(survivor.screen, ready.screen);
  const slot = `document.querySelector('section[aria-label="screen-demo"]')`;
  await dom(`${slot}?.querySelector('[role="status"]') && !${slot}.querySelector('iframe')`);

  assert.deepEqual((await screenAfter('witness.ownPage()', 'none')).screen, { state: 'none' });
  await dom(`document.querySelector('main.standalone-app iframe[title="Own page"]')`);
  console.log('Screen context: opening, tabs, counts, pane focus and folding, enrolled, quiet frame, reconnect, owner replacement, retained deleted tab, placed App unavailability after a listener throws, and own page passed.');

  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness?compact` });
  await evaluate('window.witnessReady');
  await evaluate(`witness.admit('lead')`);
  const button = label => `document.querySelector('button[aria-label="${label}"]')`;
  const tap = async (x, y) => {
    await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const press = async selector => {
    await dom(`${selector}?.getBoundingClientRect().width`);
    const [x, y] = await evaluate(`(() => { const r = (${selector}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await tap(x, y);
  };
  const sheet = `document.querySelector('dialog.work-sheet[open]')`;
  const openSheet = async () => {
    await press(button('Expand right panel'));
    await dom(`${sheet}?.querySelector('iframe[title="On screen"]')?.getBoundingClientRect().width`);
  };
  const closeSheet = async () => {
    await press(`${sheet}?.querySelector('button[aria-label="Close"]')`);
    await dom(`!${sheet}`);
  };
  const readDraft = async expected => {
    const sample = await evaluate('witness.sample()');
    assert(sample.field.width > 0 && sample.field.height > 0, 'App draft field is visible');
    assert.equal(sample.draft, expected);
    return sample;
  };
  await openSheet();
  await evaluate(`witness.visible(${predicate('ready', 'lead')})`);
  const blank = await readDraft('');
  assert(blank.loadId, 'App identifies its loaded document');
  const [frameX, frameY] = await evaluate(`(() => { const r = ${sheet}.querySelector('iframe[title="On screen"]').getBoundingClientRect(); return [r.x, r.y]; })()`);
  const { x, y, width, height } = blank.field;
  await tap(frameX + x + width / 2, frameY + y + height / 2);
  await evaluate(`witness.visible(event => event.page === 'draft-focus')`);
  const draft = 'Draft typed in the App';
  await call('Input.insertText', { text: draft });
  assert.equal((await readDraft(draft)).loadId, blank.loadId);
  await closeSheet();
  await openSheet();
  assert.equal((await readDraft(draft)).loadId, blank.loadId);
  await closeSheet();
  await press(button('Open thread list'));
  await press(`document.querySelector('a[href="#/conversation/broken"]')`);
  await dom(`!${sheet} && document.querySelector('[data-conversation-thread="broken"]')`);
  await evaluate(`witness.admit('broken')`);
  await dom(`!${sheet} && document.querySelector('[data-conversation-thread="broken"] [data-conversation-composer]')`);
  await openSheet();
  const switched = await readDraft(draft);
  assert.equal(switched.loadId, blank.loadId);
  assert.equal(switched.screen.thread_id, 'broken');
  console.log('390 px sheet: the same App document and visible draft survive close/reopen and a conversation change while closed.');
} finally { if (browser) await browser.close(); await server.close(); }
