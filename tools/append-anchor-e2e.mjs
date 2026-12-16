// Run with `node tools/append-anchor-e2e.mjs /path/to/Chrome` after `npm --prefix web ci`.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../web/node_modules/vite/dist/node/index.js';
import { launchChrome } from './chrome-pipe.mjs';
import { watchReadingAnchor, checkReadingAnchor } from './reading-anchor-witness.mjs';

const chrome = process.argv[2];
assert(chrome, 'Pass the Chrome executable');
for (const key of ['SHELLBOY_SOCKET', 'SHELLBOY_INSTANCE', 'SHELLBOY_ORIGIN']) assert(!(key in process.env), `Unset ${key}`);
const root = fileURLToPath(new URL('../web', import.meta.url));
const server = await createServer({ root, configFile: false, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } }, plugins: [{ name: 'append-anchor-fixture', configureServer(vite) {
    vite.middlewares.use('/fixture', (_, response) => {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><html data-ds="console"><meta name="viewport" content="width=device-width,initial-scale=1"><script type="module" src="/designs/console/test/browser/append-anchor.tsx"></script>');
    });
  } }] });
const profile = await mkdtemp(join(tmpdir(), 'studio-append-anchor-'));
const watchdog = AbortSignal.timeout(30_000);
let browser;
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/fixture`;
  browser = launchChrome(chrome, profile, () => {}, watchdog);
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async (fn, ...args) => {
    const reply = await call('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  const cases = [];
  for (const width of [1280, 390]) for (const mode of ['tail', 'above', 'below']) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: `${url}?width=${width}&mode=${mode}` });
    const point = await evaluate(() => new Promise(resolve => {
      const ready = () => {
        const box = document.querySelector('.convo .scroll');
        if (!window.appendAnchorFixture || !box?.scrollTop) return requestAnimationFrame(ready);
        const rect = box.getBoundingClientRect();
        resolve({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, deltaY: -Math.round(box.clientHeight * 1.65) });
      };
      requestAnimationFrame(ready);
    }));
    const wheel = deltaY => call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaY, deltaX: 0 });
    await wheel(point.deltaY);
    const group = await evaluate(mode => new Promise(resolve => {
      const ready = () => {
        if (!document.querySelector('.jump-newest button')) return requestAnimationFrame(ready);
        const summary = document.querySelector('summary[data-windowed-heading][data-node="group"]');
        if (mode === 'tail') return resolve(null);
        if (!summary) return requestAnimationFrame(ready);
        const details = summary.closest('details');
        details.open = true;
        resolve(details.dataset.workGroup);
      };
      requestAnimationFrame(ready);
    }), mode);
    if (group) await evaluate(group => new Promise(resolve => {
      const opened = () => [...document.querySelectorAll('details[data-work-group][open]')].some(node => node.dataset.workGroup === group)
        ? resolve(true) : requestAnimationFrame(opened);
      requestAnimationFrame(opened);
    }), group);
    await wheel(-8);
    await evaluate(() => new Promise(resolve => {
      const box = document.querySelector('.convo .scroll');
      let previous, unchanged = 0;
      const frame = () => {
        const geometry = [box.scrollTop, box.scrollHeight, ...[...box.querySelectorAll('[data-viewport-key]')].map(row => row.getBoundingClientRect().top)].join();
        unchanged = previous === geometry ? unchanged + 1 : 0;
        previous = geometry;
        if (unchanged >= 4) resolve(true); else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }));
    const anchor = await evaluate(watchReadingAnchor, '[data-viewport-key]', 0, true);
    for (let index = 0; index < 12; index++) {
      await evaluate(index => window.appendAnchorFixture(index), index);
      await evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    }
    const held = await evaluate(checkReadingAnchor, true);
    const detached = await evaluate(() => !!document.querySelector('.jump-newest button'));
    cases.push({ width, mode, anchor, ...held, detached });
    console.log(JSON.stringify(cases.at(-1)));
  }
  assert(cases.every(row => !row.lost && row.drift <= 1 && row.detached), 'Detached reading position must stay within 1 CSS px during all appends');
  console.log('APPEND_ANCHOR_OK');
} finally {
  try { await browser?.close(); } finally { await server.close(); await rm(profile, { recursive: true }); }
}
