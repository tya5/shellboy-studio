// Run with `node tools/append-anchor-e2e.mjs /path/to/Chrome` after `npm --prefix web ci`.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../web/node_modules/vite/dist/node/index.js';
import { releaseVersions } from '../web/release-versions.ts';
import { removeBrowserScratch } from '../web/test-support/remove-browser-scratch.mjs';
import { launchChrome } from './chrome-pipe.mjs';
import { watchReadingAnchor, checkReadingAnchor } from './reading-anchor-witness.mjs';

const chrome = process.argv[2];
assert(chrome, 'Pass the Chrome executable');
for (const key of ['SHELLBOY_SOCKET', 'SHELLBOY_INSTANCE', 'SHELLBOY_ORIGIN']) assert(!(key in process.env), `Unset ${key}`);
const root = fileURLToPath(new URL('../web', import.meta.url));
const server = await createServer({ root, configFile: false, define: releaseVersions, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } }, plugins: [{ name: 'conversation-witness-fixture', configureServer(vite) {
    for (const [route, entry] of [['/fixture', 'append-anchor'], ['/file-actions', 'conversation-file-actions']]) {
      vite.middlewares.use(route, (_, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end(`<!doctype html><html data-ds="console"><meta name="viewport" content="width=device-width,initial-scale=1"><script type="module" src="/designs/console/test/browser/${entry}.tsx"></script>`);
      });
    }
  } }] });
const profile = await mkdtemp(join(tmpdir(), 'studio-append-anchor-'));
// One deadline at a time: start-up, each case, then closing. The DevTools calls of the running stage fail when it
// expires, and the error names the stage, so a slow stage is not read as a product failure.
const deadline = new AbortController();
let stage = { name: 'start-up', timer: undefined };
const begin = (name, ms) => {
  clearTimeout(stage.timer);
  stage = { name, timer: setTimeout(() => deadline.abort(), ms) };
};
const within = async (name, ms, work) => {
  begin(name, ms);
  try { return await work(); } catch (error) {
    throw deadline.signal.aborted ? new Error(`${name}: exceeded its ${ms / 1000} s deadline`, { cause: error }) : error;
  }
};
const CASE_MS = 20_000;
let browser;
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/fixture`;
  const { sessionId } = await within('start-up', 15_000, () => {
    browser = launchChrome(chrome, profile, () => {}, deadline.signal);
    return browser.attachStartupPage();
  });
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async (fn, ...args) => {
    const reply = await call('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  const cases = [];
  for (const width of [1280, 390]) for (const mode of width === 1280 ? ['tail', 'above', 'below', 'keyed'] : ['tail', 'above', 'below']) await within(`case ${width} ${mode}`, CASE_MS, async () => {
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
    const wheel = async deltaY => {
      await evaluate(deltaY => {
        const box = document.querySelector('.convo .scroll');
        const start = box.scrollTop;
        window.readerScroll = new Promise(resolve => {
          const end = () => {
            if ((box.scrollTop - start) * Math.sign(deltaY) < Math.abs(deltaY) / 2) return;
            box.removeEventListener('scrollend', end);
            resolve(true);
          };
          box.addEventListener('scrollend', end);
        });
      }, deltaY);
      await call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaY, deltaX: 0 });
      await evaluate(() => window.readerScroll);
    };
    const waitFor = (read, ...args) => evaluate((src, values) => new Promise(resolve => {
      const predicate = (0, eval)(`(${src})`);
      const frame = () => {
        const result = predicate(...values);
        if (result) resolve(result); else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }), String(read), args);
    // Studio 592: a quiet window with a mounted Work group schedules no scroller frame once it settles. Settled is
    // the first display frame with no scroller frame outstanding (scheduled, not yet run or cancelled) and none
    // scheduled since the previous display frame; then 60 more display frames must schedule none. Display frames are
    // the clock, not milliseconds: the loop this guards scheduled one every frame.
    const idleFrames = () => evaluate(() => new Promise(resolve => {
      const counter = window.scrollerFrames, mounted = !!document.querySelector('.convo .scroll .conversation-row.steps');
      let last = counter.scheduled, frames = 0, quietAt, after = 0;
      const tick = () => {
        frames++;
        const scheduled = counter.scheduled - last;
        last = counter.scheduled;
        if (quietAt === undefined) {
          if (!scheduled && !counter.outstanding) quietAt = frames;
          else if (frames >= 120) return resolve({ mounted, settled: false, scheduled: counter.scheduled });
        } else {
          after += scheduled;
          if (frames - quietAt >= 60) return resolve({ mounted, settled: true, scheduled: after });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    const idle = [];
    await wheel(point.deltaY);
    await waitFor(() => !!document.querySelector('.jump-newest button'));
    if (mode !== 'tail') {
      await waitFor(() => !!document.querySelector('summary[aria-label="Work: 1 tool"]'));
      await evaluate(() => document.querySelector('summary[aria-label="Work: 1 tool"]').click());
      await waitFor(() => {
        const group = document.querySelector('details[open] > summary[aria-label="Work: 1 tool"]')?.parentElement;
        return group?.querySelector('details > summary')?.getBoundingClientRect().height > 0;
      });
    }
    if (mode === 'keyed') {
      // Read from the open Work heading, with its original tool just inside the viewport.
      const delta = await evaluate(() => {
        const box = document.querySelector('.convo .scroll');
        const heading = box.querySelector('details[open] > summary[aria-label="Work: 1 tool"]');
        return Math.round(heading.getBoundingClientRect().top - box.getBoundingClientRect().top + 8);
      });
      await wheel(delta);
    } else await wheel(-64);
    if (mode !== 'tail') idle.push({ position: 'scrolled-up', ...await idleFrames() });
    const anchor = await evaluate(watchReadingAnchor, '[data-viewport-key]', 0, true);
    for (let index = 0; index < (mode === 'keyed' ? 1 : 12); index++) {
      await evaluate(index => window.appendAnchorFixture(index), index);
      assert(await evaluate(() => !!document.querySelector('.jump-newest button')), 'Append must not reattach the reader');
      await evaluate(checkReadingAnchor);
    }
    const held = await evaluate(checkReadingAnchor, true);
    const detached = await evaluate(() => !!document.querySelector('.jump-newest button'));
    await evaluate(() => document.querySelector('.jump-newest button').click());
    await waitFor(() => !document.querySelector('.jump-newest button'));
    idle.push({ position: 'following', ...await idleFrames() });
    cases.push({ width, mode, anchor, ...held, detached, idle });
    console.log(JSON.stringify(cases.at(-1)));
  });
  assert(cases.every(row => !row.lost && row.drift <= 1 && row.detached), 'Detached reading position must stay within 1 CSS px during all appends');
  assert(cases.every(row => row.idle.length === (row.mode === 'tail' ? 1 : 2) && row.idle.every(check => check.mounted && check.settled && check.scheduled === 0)),
    'A quiet conversation with a mounted Work group must schedule no scroller frame, following or scrolled up');
  console.log('APPEND_ANCHOR_OK');
  for (const mode of ['file-handoff', 'file-refusal']) await within(mode, 60_000, async () => {
    const witnessUrl = new URL(`/file-actions?mode=${mode}`, url).href;
    await call('Page.navigate', { url: witnessUrl });
    await evaluate(mode => new Promise((resolve, reject) => {
      const started = () => {
        if (new URLSearchParams(location.search).get('mode') !== mode || !window.conversationFileActions) return requestAnimationFrame(started);
        window.conversationFileActions.then(resolve, reject);
      };
      started();
    }), mode);
    console.log(`CONVERSATION_FILE_ACTION_OK ${mode}`);
  });
} finally {
  begin('closing', 15_000);
  try { await browser?.close(); } finally { clearTimeout(stage.timer); await server.close(); await removeBrowserScratch(profile); }
}
