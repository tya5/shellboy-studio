// Sidebar rows witness (Studio #735): which panels of a horizontal container share a row, in real Chrome, through layout files.
// From web/: npm run check:sidebar-rows   (CHROME_BIN names another Chrome; ROWS_CAPTURES keeps a picture of every case)
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';
import { removeBrowserScratch } from '../../../../test-support/remove-browser-scratch.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const captures = process.env.ROWS_CAPTURES;
if (captures) mkdirSync(captures, { recursive: true });
const api = readFileSync(resolve('../src/apps/api.js'), 'utf8');
const css = readFileSync(resolve('designs/console/system/tokens/light.css'), 'utf8') + readFileSync(resolve('../src/apps/ui.css'), 'utf8');
const app = `<!doctype html><meta charset=utf-8><link rel=stylesheet href=/_shellboy/ui.css><script src=/_shellboy/api.js></script>
<body style="padding:8px 12px"><label>Notes <input id=draft autocomplete=off></label>
<script>
const loadId = crypto.randomUUID(), draft = document.querySelector('#draft');
new PerformanceObserver(() => parent.postMessage({ rowsDrawn: true }, '*')).observe({ type: 'paint', buffered: true });
for (const type of ['focus', 'blur']) draft.addEventListener(type, () => parent.postMessage({ rowsField: type }, '*'));
addEventListener('message', event => {
  if (event.source !== parent || !event.data?.sampleRows) return;
  const { x, y, width, height } = draft.getBoundingClientRect();
  parent.postMessage({ rowsWitness: { loadId, draft: draft.value, focused: document.hasFocus() && document.activeElement === draft, field: { x, y, width, height } } }, '*');
});
</script>`;
const server = await createServer({ configFile: false, logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, server: { host: '127.0.0.1', port: 0, hmr: false },
  plugins: [{ name: 'rows-witness', enforce: 'pre', resolveId(id) { if (id === '/rows-witness.tsx') return join(here, 'sidebar-rows.tsx'); },
    configureServer(s) { s.middlewares.use(async (req, res, next) => {
      const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
      if (req.url === '/_shellboy/api.js') return send('text/javascript', api);
      if (req.url === '/_shellboy/ui.css') return send('text/css', css);
      if (/^\/a\/[a-f0-9]{32}\/index\.html$/.test(req.url)) return send('text/html', app);
      if (!req.url.startsWith('/witness?')) return next();
      send('text/html', await s.transformIndexHtml(req.url, '<!doctype html><meta charset=utf-8><div id=app></div><script type=module src=/rows-witness.tsx></script>'));
    }); } }] });
const scratch = await mkdtemp(join(tmpdir(), 'studio-sidebar-rows-'));
let browser;
let waiting = 'the browser';
try {
  await server.listen();
  browser = launchChrome(chrome, join(scratch, 'profile'), event => { if (event.method === 'Runtime.exceptionThrown') console.error(JSON.stringify(event.params.exceptionDetails).slice(0, 600)); }, AbortSignal.timeout(90_000));
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails).slice(0, 600));
    return result.result.value;
  };
  const drawn = async (outcome, expression) => { waiting = outcome; await evaluate(`witness.drawn(() => ${expression}).then(() => true)`); };
  const rowsDrawn = (region, rows) => drawn(`${region} rows ${JSON.stringify(rows)}`, `JSON.stringify(witness.rows('${region}')) === '${JSON.stringify(rows)}'`);
  const resize = (width, height = 900) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const mouse = (type, x, y) => call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); };
  const centre = expression => evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const open = async (layout, { left, right, theme = 'light' } = {}) => {
    waiting = `the page with ${layout}`;
    await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness?${new URLSearchParams({ layout, theme, ...(left && { left }), ...(right && { right }) })}` });
    await evaluate('window.witnessReady');
  };
  const capture = async name => { if (captures) writeFileSync(join(captures, `${name}.png`), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `window.witnessReady = new Promise(resolve => window.addEventListener('rows-witness-ready', () => resolve(true), { once: true }));` });

  // Each sidebar, two and four panels, at the default and at a wide width.
  const narrow = { two: [[1], [2]], four: [[1], [2], [3], [4]] }, wide = { two: [[1, 2]], four: [[1, 2], [3, 4]] };
  for (const region of ['right', 'left']) for (const count of ['two', 'four']) for (const [name, widths, expected] of [
    ['default', {}, narrow[count]], ['wide', region === 'right' ? { right: 640 } : { left: 640, right: 280 }, wide[count]]]) {
    await resize(1700);
    await open(`${region}-${count}`, widths);
    await rowsDrawn(region, expected);
    const found = await evaluate(`witness.measured('${region}')`);
    const label = `${region} ${count} ${name}`;
    for (const [heading, width] of found.names) assert(width > 0, `${label}: the heading ${heading} is drawn`);
    if (region === 'right') assert(found.names.length > 0, `${label}: panels have headings`);
    if (name === 'wide') for (const width of found.widths) assert(width >= 260, `${label}: a cell that shares a row keeps 260 px, not ${width}`);
    await capture(`${region}-${count}-${name}`);
  }

  // From 900 to 1179 px the right sidebar is a sheet with its own width.
  await resize(1000);
  await open('right-two');
  await drawn('the right panel button', `document.querySelector('button[aria-label="Expand right panel"]')?.getBoundingClientRect().width`);
  await click(...await centre(`document.querySelector('button[aria-label="Expand right panel"]')`));
  await drawn('the sheet with its panels', `document.querySelector('dialog.work-sheet[open] .layout-cell')?.getBoundingClientRect().width`);
  await rowsDrawn('right', [[1, 2]]);
  await capture('right-two-sheet');

  // The main area keeps one row, however narrow.
  await resize(1300);
  await open('main');
  await rowsDrawn('main', [[1, 2, 3, 4]]);

  // Tabs beside an App in a sidebar that the tab group bounds: a long page scrolls itself, and the App stays whole.
  await resize(1700, 620);
  await open('tabs-app');
  const threadTab = `[...document.querySelectorAll('.inspector-region [role=tab]')].find(tab => tab.textContent.includes('Thread'))`;
  await drawn('the Thread tab', threadTab);
  await evaluate(`${threadTab}.click()`);
  await drawn('the Thread tab page longer than its cell', `[...document.querySelectorAll('.inspector-region [role=tabpanel]:not([hidden]), .inspector-region [role=tabpanel]:not([hidden]) *')].some(e => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY === 'auto')`);
  const whole = await evaluate(`({ app: witness.box(witness.slot('notes')), frame: witness.box(witness.frame('notes')), region: witness.box(document.querySelector('.inspector-region')) })`);
  assert.equal(whole.app.height, 168, 'the App keeps its regular height beside a long tab page');
  assert(whole.app.bottom <= whole.region.bottom && whole.frame.bottom <= whole.region.bottom, 'the App is inside the sidebar');
  await capture('tabs-app');
  // Too low for both: the rows share the height, and the App's own cell scrolls to its end.
  await resize(1700, 380);
  const cell = `witness.slot('notes').closest('.layout-cell')`;
  await drawn('the App cell lower than the App', `${cell}.scrollHeight > ${cell}.clientHeight`);
  await evaluate(`${cell}.scrollTop = ${cell}.scrollHeight`);
  await drawn('the end of the App in its cell', `witness.box(witness.slot('notes')).bottom <= witness.box(${cell}).bottom + 1 && witness.box(${cell}).bottom <= witness.box(document.querySelector('.inspector-region')).bottom + 1`);

  // One live drag across the switch and back: the App's page, draft and the panels stay; the handle keeps the focus it took.
  await resize(1700);
  await open('tabs-app');
  await rowsDrawn('right', [[1], [2]]);
  const placed = () => drawn('the App frame over its slot', `witness.painted.includes(witness.frame('notes')?.contentWindow) && Math.abs(witness.box(witness.frame('notes')).x - witness.box(witness.slot('notes')).x) < 2 && Math.abs(witness.box(witness.frame('notes')).y - witness.box(witness.slot('notes')).y) < 2`);
  const focusField = async () => {
    await placed();
    // A picture is answered from a presented frame: from then on a press at the App's place reaches the App.
    await call('Page.captureScreenshot', { format: 'png' });
    const at = await evaluate(`witness.box(witness.frame('notes'))`), { field } = await evaluate(`witness.sample('notes')`);
    await click(at.x + field.x + field.width / 2, at.y + field.y + field.height / 2);
    await drawn('the focus in the App field', `witness.field === 'focus'`);
  };
  await focusField();
  const blank = await evaluate(`witness.sample('notes')`);
  await call('Input.insertText', { text: 'Kept' });
  const kept = async (focused, draft = 'Kept') => {
    const now = await evaluate(`witness.sample('notes')`);
    assert.deepEqual([now.loadId, now.draft, now.focused], [blank.loadId, draft, focused], 'the same App page with its draft and focus');
  };
  await kept(true);
  await evaluate(`window.before = [...witness.cells('right'), ...document.querySelectorAll('.inspector-region [role=tab]'), witness.frame('notes')]`);
  const handle = `document.querySelector('.layout-separator[data-edge=right]')`;
  const [x, y] = await centre(handle);
  await mouse('mousePressed', x, y);
  for (const [to, rows] of [[x - 300, [[1, 2]]], [x, [[1], [2]]], [x - 300, [[1, 2]]]]) {
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to, y, button: 'left', buttons: 1 });
    await rowsDrawn('right', rows);
    await kept(false);
    assert(await evaluate(`document.activeElement === ${handle}`), 'the dragged handle keeps the focus');
  }
  await mouse('mouseReleased', x - 300, y);
  await rowsDrawn('right', [[1, 2]]);
  await placed();
  assert(await evaluate(`before.every((e, i) => e === [...witness.cells('right'), ...document.querySelectorAll('.inspector-region [role=tab]'), witness.frame('notes')][i])`), 'no panel, tab or App is made again');
  await capture('dragged');

  // The window crosses the switch while a field of the App has the focus: it keeps it, and typing goes on.
  await focusField();
  await kept(true);
  await resize(1300);
  await rowsDrawn('right', [[1], [2]]);
  await kept(true);
  await call('Input.insertText', { text: ' here' });
  await kept(true, 'Kept here');
  await resize(1700);
  await rowsDrawn('right', [[1, 2]]);
  await kept(true, 'Kept here');
  console.log('Sidebar rows: two and four panels in both sidebars, the sheet, main, tabs beside an App, a live drag and a window resize passed.');
} catch (error) {
  throw new Error(`Sidebar rows, last waiting for ${waiting}`, { cause: error });
} finally { if (browser) await browser.close(); await server.close(); await removeBrowserScratch(scratch); }
