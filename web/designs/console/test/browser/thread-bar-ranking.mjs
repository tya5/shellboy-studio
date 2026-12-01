// Run from the web workspace: node designs/console/test/browser/thread-bar-ranking.mjs [screenshot-directory] [before|after]
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';

const lang = process.env.FIXTURE_LANG === 'ja' ? '&lang=ja' : '';
const [out, stage = 'after'] = process.argv.slice(2);
const profile = await mkdtemp(join(tmpdir(), 'studio-thread-bars-'));
const vite = await createServer({ configFile: false, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  optimizeDeps: { noDiscovery: true, include: ['preact', 'preact/hooks', 'preact/jsx-dev-runtime', '@preact/signals', '@preact/signals-core', 'markdown-it', 'qrcode-generator'] }, server: { host: '127.0.0.1', port: 0 } });
await vite.listen();
let onReady;
const chrome = launchChrome(process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', profile, event => {
  if (event.method === 'Runtime.bindingCalled' && event.params.name === 'threadRankingReady') onReady?.(JSON.parse(event.params.payload));
});

function measure({ rows, tokens }) {
  return rows.map(({ id, action, value, formatted }) => {
    const button = [...document.querySelectorAll('tbody button')].find(candidate => candidate.getAttribute('aria-label') === action);
    if (!button) throw Error(`Missing ranking action: ${action}`);
    const row = button.closest('tr');
    const track = row.querySelector('.ranked-bar-track');
    const header = [...row.closest('table').querySelectorAll('th[scope="col"]')].find(cell => cell.textContent.trim() === tokens);
    const number = row.cells[header?.cellIndex];
    if (!track || number?.textContent.trim() !== formatted) throw Error(`Missing bar or exact token count for ${action}`);
    const range = document.createRange();
    range.selectNodeContents(document.createTreeWalker(number, NodeFilter.SHOW_TEXT).nextNode());
    const { left, width } = track.getBoundingClientRect();
    const right = Math.max(...Array.from(range.getClientRects(), box => box.right));
    const fill = [...track.children].reduce((sum, part) => sum + part.getBoundingClientRect().width, 0);
    return { id, value, left, width, fill, right, truncated: button.scrollWidth > button.clientWidth };
  });
}

try {
  const { sessionId } = await chrome.attachStartupPage();
  const cmd = (method, args) => chrome.call(method, args, sessionId);
  const evaluate = async expression => {
    const result = await cmd('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await cmd('Page.enable');
  await cmd('Runtime.enable');
  await cmd('Runtime.addBinding', { name: 'threadRankingReady' });
  for (const width of [1280, 390]) for (const theme of ['light', 'console']) {
    await cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    const url = `http://127.0.0.1:${vite.httpServer.address().port}/designs/console/test/browser/integration-fixture.html?view=thread-bar-ranking&theme=${theme}${lang}#/analytics/threads`;
    // Subscribe before navigating; only the settled fixture at this URL completes navigation.
    const deadline = AbortSignal.timeout(10_000);
    let abort;
    const ready = new Promise((resolve, reject) => {
      abort = () => reject(Error(`Ranking fixture did not become ready: ${url}`));
      deadline.addEventListener('abort', abort, { once: true });
      onReady = data => { if (data.url === url) resolve(data); };
    });
    let fixture;
    try {
      const navigate = cmd('Page.navigate', { url }).then(result => assert.ok(!result.errorText && result.loaderId, `Navigation failed: ${result.errorText ?? url}`));
      [fixture] = await Promise.all([ready, navigate]);
    } finally {
      onReady = undefined;
      deadline.removeEventListener('abort', abort);
    }
    const metrics = await evaluate(`(${measure})(${JSON.stringify(fixture)})`);
    console.log(JSON.stringify({ stage, width, theme, metrics }));
    if (out) {
      const { data } = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(join(out, `${stage}-${width}-${theme}.png`), Buffer.from(data, 'base64'));
    }
    if (stage === 'before') continue;
    const top = metrics.reduce((a, b) => a.value > b.value ? a : b);
    assert.ok(top.width > 0 && Math.abs(top.fill - top.width) < 1, 'largest fixture value fills the track');
    for (const row of metrics) {
      assert.ok(Math.abs(row.left - top.left) < 1, `${row.id}: common baseline`);
      assert.ok(Math.abs(row.width - top.width) < 1, `${row.id}: common track width`);
      assert.ok(Number.isFinite(row.right) && Math.abs(row.right - top.right) < 1, `${row.id}: common numeric right edge`);
      assert.ok(Math.abs(row.fill - top.width * row.value / top.value) < 1, `${row.id}: fill matches its fixture value on the shared scale`);
    }
    const long = fixture.rows.find(row => row.id === 'long');
    assert.ok(metrics.find(row => row.id === long.id).truncated, 'long label does not expand its column');
    const titleButton = `[...document.querySelectorAll('tbody button')].find(b => b.getAttribute('aria-label') === ${JSON.stringify(long.action)})`;
    const titleVisible = `[...document.querySelectorAll(':popover-open')].some(tip => tip.textContent.trim() === ${JSON.stringify(long.title)})`;
    if (width === 1280) {
      const point = await evaluate(`(() => { const box = ${titleButton}.getBoundingClientRect(); return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }; })()`);
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await evaluate(titleVisible), true, 'desktop pointer hover shows the full label');
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      assert.equal(await evaluate(titleVisible), false, 'moving away hides the full label');
    }
    // Each iteration dispatches a real Tab and observes its resulting focus, not elapsed time.
    let reached = false;
    const tab = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
    for (let steps = 0; steps < 100 && !reached; steps++) {
      await cmd('Input.dispatchKeyEvent', { type: 'keyDown', ...tab });
      await cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...tab });
      reached = await evaluate(`document.activeElement === ${titleButton}`);
    }
    assert.ok(reached, 'Tab navigation reaches the named Thread action');
    assert.equal(await evaluate(titleVisible), true, 'keyboard focus shows the full label');
  }
} finally {
  await chrome.close();
  await vite.close();
  if (chrome.status() !== 'running') await rm(profile, { recursive: true });
}
