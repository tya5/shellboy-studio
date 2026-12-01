// Run from the web workspace: node designs/console/test/browser/thread-bar-ranking.mjs [screenshot-directory] [before|after]
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';

const [out, stage = 'after'] = process.argv.slice(2);
const profile = await mkdtemp(join(tmpdir(), 'studio-thread-bars-'));
const vite = await createServer({ configFile: false, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  optimizeDeps: { noDiscovery: true, include: ['preact', 'preact/hooks', 'preact/jsx-dev-runtime', '@preact/signals', '@preact/signals-core', 'markdown-it', 'qrcode-generator'] }, server: { host: '127.0.0.1', port: 0 } });
await vite.listen();
const chrome = launchChrome(process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', profile);
try {
  const { sessionId } = await chrome.attachStartupPage();
  const cmd = (method, args) => chrome.call(method, args, sessionId);
  const evaluate = async expression => {
    const result = await cmd('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 120; i++) {
      const result = await evaluate(expression);
      if (result) return result;
      await delay(100);
    }
    console.error(await evaluate(`document.body.innerText`));

    throw Error(`Not ready: ${expression}`);
  };
  await cmd('Page.enable');
  for (const width of [1280, 390]) for (const theme of ['light', 'console']) {
    const height = 900;
    await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width === 390 });
    const url = `http://127.0.0.1:${vite.httpServer.address().port}/designs/console/test/browser/integration-fixture.html?view=thread-bar-ranking&theme=${theme}#/analytics/threads`;
    await cmd('Page.navigate', { url });
    await until(`document.querySelectorAll('.ranked-bar-track').length === 3`);
    const metrics = await evaluate(`Array.from(document.querySelectorAll('.ranked-bar-track'), track => {
      const row = track.closest('tr');
      const label = row.querySelector('button');
      const number = Array.from(row.cells).find(cell => /^(120,000|30,000|12,000)$/.test(cell.textContent.trim()));
      const range = document.createRange(); range.selectNodeContents(document.createTreeWalker(number, NodeFilter.SHOW_TEXT).nextNode());
      const rect = track.getBoundingClientRect();
      const right = Math.max(...Array.from(range.getClientRects(), box => box.right));
      const fill = Array.from(track.children).reduce((sum, part) => sum + part.getBoundingClientRect().width, 0);
      return { left: rect.left, width: rect.width, fill, right, value: Number(number.textContent.trim().replaceAll(',', '')), label: label.textContent.trim(), truncated: label.scrollWidth > label.clientWidth };
    })`);
    console.log(JSON.stringify({ stage, width, theme, metrics }));
    if (out) {
      const { data } = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(join(out, `${stage}-${width}-${theme}.png`), Buffer.from(data, 'base64'));
    }
    if (stage === 'before') continue;
    const [top] = metrics;
    assert.deepEqual(metrics.map(row => row.value), [120000, 30000, 12000]);
    for (const row of metrics) {
      assert.ok(Math.abs(row.left - top.left) < 1, 'bars have a common baseline');
      assert.ok(Math.abs(row.right - top.right) < 1, 'values have a common right edge');
      assert.ok(row.width > 0 && Math.abs(row.fill - top.fill * row.value / top.value) < 1, 'bar width is proportional to value');
    }
    const title = metrics[1].label;
    assert.ok(metrics[1].truncated, 'long label does not expand its column');
    const titleButton = `Array.from(document.querySelectorAll('table button')).find(b => b.textContent.trim() === ${JSON.stringify(title)})`;
    const titleVisible = `Array.from(document.querySelectorAll(':popover-open')).some(tip => tip.textContent.trim() === ${JSON.stringify(title)})`;
    if (width === 1280) {
      await evaluate(`${titleButton}.scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const point = await evaluate(`(() => { const box = ${titleButton}.getBoundingClientRect(); return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }; })()`);
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await until(titleVisible);
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await until(`!(${titleVisible})`);
    }
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await evaluate(`${titleButton}.focus()`);
    await until(titleVisible);
  }
} finally {
  await chrome.close();
  await vite.close();
  if (chrome.status() !== 'running') await rm(profile, { recursive: true });
}
