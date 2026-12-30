// Real sandboxed App frame on a synthetic owner. From web/: node designs/console/test/browser/screen-context.mjs CHROME PROFILE FRAME_PNG
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [chrome, profile, output] = process.argv.slice(2);
assert(chrome && profile && output);
mkdirSync(profile, { recursive: true });
const api = readFileSync(resolve('../src/apps/api.js'), 'utf8');
const css = readFileSync(resolve('designs/console/system/tokens/console.css'), 'utf8') + readFileSync(resolve('../src/apps/ui.css'), 'utf8');
const app = subscribe => `<!doctype html><meta charset=utf-8><link rel=stylesheet href=/_shellboy/ui.css><script src=/_shellboy/api.js></script>
<body style="padding:8px 12px"><h1 class=sb-group-label>On screen</h1><strong id=title></strong><p id=status></p>
<script>
const send = (packet) => parent.postMessage({screenWitness:packet}, '*');
${subscribe ? `shellboy.screen.onChange(screen => {
  title.textContent = screen.title || screen.state;
  const count = screen.awaiting;
  status.textContent = [screen.status, screen.attention === 'awaiting' && count ? 'Awaiting you: ' + count.count + (count.exact ? '' : '+') : null].filter(Boolean).join(' / ');
  send({page:'demo', screen});
});` : `addEventListener('message', event => { if (event.data?.type === 'screen') send({page:'quiet', screen:event.data}); }); send({page:'quiet'});`}
</script>`;
const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'screen-witness', enforce: 'pre', resolveId(id) { if (id === '/screen-witness.tsx') return join(here, 'screen-context.tsx'); },
    configureServer(s) { s.middlewares.use(async (req, res, next) => {
      const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
      if (req.url === '/_shellboy/api.js') return send('text/javascript', api);
      if (req.url === '/_shellboy/ui.css') return send('text/css', css);
      if (/^\/a\/[ab]{32}\/index\.html$/.test(req.url)) return send('text/html', app(req.url.startsWith('/a/a')));
      if (req.url !== '/witness') return next();
      send('text/html', await s.transformIndexHtml(req.url, '<!doctype html><meta charset=utf-8><div id=app></div><script type=module src=/screen-witness.tsx></script>'));
    }); } }] });
let browser;
try {
  await server.listen();
  browser = launchChrome(chrome, profile, event => { if (event.method === 'Runtime.exceptionThrown') console.error(event.params.exceptionDetails); }, AbortSignal.timeout(100_000));
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const until = async expression => {
    const found = await evaluate(`new Promise(resolve => { const end = performance.now() + 6000; const find = () => (${expression}) ? resolve(true) : performance.now() >= end ? resolve(false) : requestAnimationFrame(find); find(); })`);
    assert(found, `${expression}: ${JSON.stringify(await evaluate('({events:globalThis.witness?.events, frames:[...document.querySelectorAll("iframe")].map(f=>f.src), text:document.body.innerText.slice(0,800)})'))}`);
  };
  const latestScreen = `witness.events.filter(event => event.page === 'demo').at(-1)?.screen`;
  const latest = () => evaluate(latestScreen);
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 1700, height: 850, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness` });
  await until(`globalThis.witness?.events.some(event => event.screen?.state === 'opening')`);
  assert.deepEqual(await latest(), { state: 'opening', thread_id: 'lead' });
  await evaluate(`Promise.all([witness.visible('ready','lead'), witness.admit('lead')])`);
  assert.deepEqual((await latest()).awaiting, { count: 0, exact: true });
  await until(`[...document.querySelectorAll('[role=tab]')].some(tab => tab.textContent.includes('Review query path'))`);
  await evaluate(`(() => { const next = witness.visible('opening','broken'); [...document.querySelectorAll('[role=tab]')].find(tab => tab.textContent.includes('Review query path')).click(); return next; })()`);
  await evaluate(`Promise.all([witness.visible('ready','broken'), witness.admit('broken')])`);
  assert.equal('awaiting' in await latest(), false);
  await evaluate(`witness.change()`);
  await until(`(${latestScreen})?.awaiting?.count === 2`);
  assert.deepEqual(await latest(), { state: 'ready', thread_id: 'broken', title: 'Review query path', status: 'running', attention: 'awaiting', awaiting: { count: 2, exact: false } });
  assert(await evaluate(`witness.events.some(event => event.page === 'quiet') && !witness.events.some(event => event.page === 'quiet' && event.screen)`));
  await evaluate('document.fonts.ready.then(() => true)');
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, Buffer.from(shot.data, 'base64'));
  const right = `document.querySelector('a[href="#/conversation/lead"]')?.closest('[data-thread-row]')?.querySelector('button[aria-haspopup=menu]')`;
  const menuItem = `[...document.querySelectorAll('[role=menuitem]')].find(row => row.textContent.trim() === 'Open to the right')`;
  await until(right);
  await evaluate(`${right}.click()`);
  await until(menuItem);
  await evaluate(`${menuItem}.click()`);
  await until(`document.querySelectorAll('[data-conversation-thread]').length === 2 && (${latestScreen})?.thread_id === 'lead'`);
  await evaluate(`document.querySelector('[data-conversation-thread="broken"]').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}))`);
  await until(`(${latestScreen})?.thread_id === 'broken'`);
  const beforeFold = await evaluate(`witness.events.filter(event => event.page === 'demo').length`);
  await call('Emulation.setDeviceMetricsOverride', { width: 970, height: 640, deviceScaleFactor: 1, mobile: false });
  await until(`document.querySelectorAll('[data-conversation-thread]').length === 1`);
  await call('Emulation.setDeviceMetricsOverride', { width: 1700, height: 850, deviceScaleFactor: 1, mobile: false });
  await until(`document.querySelectorAll('[data-conversation-thread]').length === 2`);
  assert.equal(await evaluate(`witness.events.filter(event => event.page === 'demo').length`), beforeFold);
  await evaluate(`(() => { const next = witness.visible('none'); witness.enroll(); return next; })()`);
  assert.deepEqual(await latest(), { state: 'none' });
  await evaluate(`witness.local()`);
  await until(`(${latestScreen})?.thread_id === 'broken'`);
  await evaluate(`witness.drop()`);
  await until(`(${latestScreen})?.state === 'unavailable' || !document.querySelector('iframe[title="On screen"]')`);
  await evaluate(`witness.reconnect()`);
  await until(`!!document.querySelector('iframe[title="On screen"]')`);
  await evaluate(`witness.admit('broken')`);
  await until(`(${latestScreen})?.state === 'ready'`);
  const old = await evaluate(`witness.holdRefresh()`);
  await evaluate(`witness.successor(); witness.oldReply(${old})`);
  await until(`(${latestScreen})?.title === 'Replacement review'`);
  assert(await evaluate(`!witness.events.some(event => event.screen?.title === 'Old owner must not appear')`));
  await evaluate(`witness.deleteCurrent()`);
  await until(`(${latestScreen})?.state === 'unavailable'`);
  assert.deepEqual(await latest(), { state: 'unavailable', thread_id: 'broken' });
  assert(await evaluate(`!!document.querySelector('[data-conversation-thread="broken"]')`));
  console.log('Screen context: opening, tab switch, exact zero, unknown, live lower bound, pane focus and folding, enrolled, quiet frame, reconnect, owner replacement with late reply, and retained deleted tab passed.');
} finally { if (browser) await browser.close(); await server.close(); }
