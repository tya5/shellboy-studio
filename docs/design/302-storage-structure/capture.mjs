import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { waitForCondition } from '../../../web/test-support/wait-for-condition.mjs';

const profile = await mkdtemp(join(tmpdir(), 'studio302-chrome-'));
const chrome = spawn(process.env.CHROME ?? 'google-chrome', [
  '--headless', '--use-mock-keychain', '--password-store=basic',
  '--disable-background-networking', '--no-first-run', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const exited = once(chrome, 'exit');
let socket;
try {
  const port = (await waitForCondition('Chrome debugging port', () => {
    if (chrome.exitCode !== null || chrome.signalCode !== null) throw new Error('Chrome exited before reporting its port');
    return readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
  }, { timeout: 15000, interval: 100 })).split('\n')[0];
  const [page] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  socket.addEventListener('error', () => { chrome.kill(); });
  await Promise.race([new Promise(resolve => socket.addEventListener('open', resolve, { once: true })), exited.then(() => { throw new Error('Chrome exited'); })]);
  let next = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    pending.get(id)?.(error, result);
    pending.delete(id);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => reject(new Error(`Timed out: ${method}`)), 15000);
    pending.set(id, (error, result) => { clearTimeout(timer); error ? reject(new Error(error.message)) : resolve(result); });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const base = process.env.PREVIEW_URL ?? 'http://127.0.0.1:49302/docs/design/302-storage-structure/';
  for (const [width, height] of [[1440, 1190], [390, 1840]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width === 390 });
    if (width === 390) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    for (const lang of ['en', 'ja']) for (const view of ['before', 'after']) {
      if (process.env.CAPTURE_VIEW && process.env.CAPTURE_VIEW !== view) continue;
      await send('Page.navigate', { url: `${base}?lang=${lang}&view=${view}` });
      await waitForCondition('ready Storage view', () => evaluate(`location.search === '?lang=${lang}&view=${view}' && document.documentElement.dataset.mockReady === 'true'`), { timeout: 15000, interval: 100 });
      await evaluate('document.fonts.ready.then(() => true)');
      const layout = await evaluate(`(() => {
        const pane = document.querySelector('.subview-main');
        const scroller = ${width} === 390 ? pane.closest('.subview') : pane;
        const chart = pane.querySelector('.mock-302-chart, .composition-bar-track');
        const disk = pane.querySelector('#mock-302-disk-headroom, #storage-disk-headroom');
        const last = disk ? disk.parentElement : pane.querySelector('.sect');
        const rect = scroller.getBoundingClientRect();
        const contents = disk ? [disk, ...last.querySelectorAll('dt, dd')] : [last];
        return { width: innerWidth, lang: document.documentElement.lang, chart: Boolean(chart),
          overflow: scroller.scrollWidth - scroller.clientWidth,
          visible: (!chart || disk && contents.length > 1) && contents.every(node => {
            const box = node.getBoundingClientRect();
            return box.top >= rect.top && box.bottom <= rect.bottom && box.height > 0;
          }) };
      })()`);
      if (!layout || layout.width !== width || layout.lang !== lang || layout.chart !== (view === 'after') || layout.overflow > 1 || !layout.visible) throw new Error(JSON.stringify({ width, lang, view, layout }));
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      const file = `${view}-${lang}-${width}.png`;
      await writeFile(process.env.SHOTS_DIR ? join(process.env.SHOTS_DIR, file) : new URL(`./shots/${file}`, import.meta.url), Buffer.from(data, 'base64'));
      console.log(`${file}: ready, no horizontal overflow, full storage breakdown visible`);
    }
  }
} finally {
  socket?.close();
  chrome.kill();
  await exited.catch(() => {});
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
