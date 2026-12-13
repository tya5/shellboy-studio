import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchChrome } from '../../tools/chrome-pipe.mjs';

const work = await mkdtemp(join(tmpdir(), 'studio-stable-badges-'));
const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const out = process.env.BADGE_CAPTURES ? resolve(process.env.BADGE_CAPTURES) : undefined;
const captureOnly = process.argv.includes('--capture-only');
assert(!captureOnly || out, '--capture-only requires BADGE_CAPTURES');
let server, browser;
try {
  const fixture = { outDir: join(work, 'dist'), rolldownOptions: { input: 'test-support/stable-badges.html' } };
  await build({ configFile: false, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, build: fixture, logLevel: 'error' });
  server = await preview({ configFile: false, build: fixture, preview: { host: '127.0.0.1', port: 0 } });
  let onLoad;
  browser = launchChrome(chrome, join(work, 'profile'), event => { if (event.method === 'Page.loadEventFired') onLoad?.(); }, AbortSignal.timeout(45000));
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params) => browser.call(method, params, sessionId);
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  await call('Page.enable');
  if (out) await mkdir(out, { recursive: true });
  const modes = new Set();
  for (const [name, vw, vh, theme, placement] of [['desktop-light', 1440, 900, 'light', 'dock'], ['desktop-dark', 1440, 900, 'dark', 'dock'], ['phone-light', 390, 844, 'light', 'sheet']]) {
    await call('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 2, mobile: vw < 500 });
    const loaded = Promise.withResolvers();
    onLoad = loaded.resolve;
    const watchdog = setTimeout(() => loaded.reject(Error('Fixture did not load')), 8000);
    try {
      await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}test-support/stable-badges.html?theme=${theme}&view=${name}` });
      await loaded.promise;
    } finally { clearTimeout(watchdog); onLoad = undefined; }
    const variant = (value, width) => evaluate(`badgeVariant(${JSON.stringify(value) ?? 'undefined'},${width},${JSON.stringify(placement)})`);
    if (!captureOnly) {
      for (const width of [500, 330, 176]) {
        const absent = await variant(undefined, width);
        modes.add(absent.mode);
        for (const [source, expected] of [[1, '1'], ['2+', '2+'], [99, '9+'], ['999+', '9+']]) {
          const state = await variant(source, width);
          assert.deepEqual(state.boxes, absent.boxes, `${name} ${width} ${source} moved tab or sibling boxes`);
          assert.equal(state.mode, absent.mode);
          assert.equal(state.count, expected);
          assert.equal(state.position, 'absolute');
          assert.equal(state.circle, String(source === 1));
          if (source === 1) assert.equal(state.badge[2], state.badge[3]);
          if (state.mode === 'icons' || state.mode === 'active') {
            assert(state.badge[0] < state.icon[0] + state.icon[2] && state.badge[1] < state.icon[1]);
          } else {
            const [x, , width] = state.boxes[1];
            assert.equal(state.badge[0] + state.badge[2], x + width);
          }
        }
      }
    }
    if (out) {
      for (const [tag, value] of [['absent', undefined], ['one', 1], ['many', 12]]) {
        await variant(value, vw < 500 ? 330 : 500);
        const screenshot = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(out, `${name}-${tag}.png`), Buffer.from(screenshot.data, 'base64'));
      }
    }
  }
  if (!captureOnly) {
    assert.deepEqual([...modes].sort(), ['active', 'all', 'icons']);
    console.log('Stable badge DOM invariant: dock and sheet tab/sibling boxes identical across all variants.');
  }
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
  await rm(work, { recursive: true, force: true });
}
