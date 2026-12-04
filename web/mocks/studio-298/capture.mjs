import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const out = process.argv[2];
if (!out) throw new Error('Usage: node capture.mjs OUTPUT_DIRECTORY');
mkdirSync(out, { recursive: true });
const base = process.env.MOCK_URL ?? 'http://127.0.0.1:4398/';
const targets = await (await fetch(`http://127.0.0.1:${process.env.CDP_PORT ?? '9397'}/json/list`)).json();
const socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
let id = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
  const response = JSON.parse(data);
  pending.get(response.id)?.(response);
  pending.delete(response.id);
};
async function cdp(method, params = {}) {
  const request = ++id;
  const response = await new Promise(resolve => {
    pending.set(request, resolve);
    socket.send(JSON.stringify({ id: request, method, params }));
  });
  if (response.error) throw Error(JSON.stringify(response.error));
  return response.result;
}
async function run(fn, ...args) {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', {
    expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
  });
  if (exceptionDetails) throw Error(result.description ?? JSON.stringify(exceptionDetails));
  return result.value;
}
async function wait(fn, ...args) {
  for (let i = 0; i < 70; ++i) {
    if (await run(fn, ...args).catch(() => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`Missing state: ${fn} ${args}\n${await run(() => document.body.innerText.slice(0, 800))}`);
}
async function click(selector, text) {
  await wait((selector, text) => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length && (text === null || el.textContent.trim() === text)), selector, text ?? null);
  await run((selector, text) => {
    const el = [...document.querySelectorAll(selector)].find(el => el.getClientRects().length && (text === null || el.textContent.trim() === text));
    el.scrollIntoView({ block: 'nearest' });
    el.click();
  }, selector, text ?? null);
}
async function go(screen, lang, width, after, remote = false) {
  const url = `${base}?screen=${screen}&lang=${lang}&width=${width}${after ? '&after' : ''}${remote ? '&remote' : ''}`;
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
  await cdp('Page.navigate', { url });
  await wait(url => location.href === url && !!document.querySelector('.view'), url);
  await run(async () => { await document.fonts.ready; });
  assert.equal(await run(() => innerWidth), width);
}
async function shot(lang, width, tag) {
  await run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(join(out, `${lang}-${width}-${tag}.png`), Buffer.from(data, 'base64'));
  console.log(lang, width, tag);
}
const row = '[data-setting-id="thread.agents"]';
const sheet = 'dialog[data-picker-sheet][open]';
const fileOrder = () => [...document.querySelectorAll('dialog[open] [data-picker-result]')]
  .filter(node => node.getClientRects().length && node.textContent.trim().endsWith('.md')).map(node => node.textContent.trim());
try {
  for (const lang of ['en', 'ja']) for (const width of [1440, 390]) {
    const ja = lang === 'ja';
    const browse = ja ? 'Core のパソコンを参照' : 'Browse the Core computer';
    const change = ja ? '変更' : 'Change';
    const use = ja ? '使う' : 'Use';
    async function open(after, remote = false) {
      await go('instruction', lang, width, after, remote);
      if (width === 390) await click('.phone-panel-footer .shell-toggle-panel');
      await click(`${row} button`, change);
    }
    await open(false);
    assert.equal(await run((row, browse) => [...document.querySelectorAll(`${row} button`)].some(node => node.textContent.trim() === browse), row, browse), false);
    await shot(lang, width, 'instruction-before');
    await open(true);
    await click(`${row} button`, browse);
    await wait(() => [...document.querySelectorAll('dialog[open] [data-picker-result]')].some(node => node.textContent.trim() === 'AGENTS.md'));
    const ascending = await run(fileOrder);
    assert(ascending.length > 1);
    await click(`${sheet} th[aria-sort=ascending] button`);
    await wait(() => !!document.querySelector('dialog[open] th[aria-sort=descending]'));
    assert.deepEqual(await run(fileOrder), [...ascending].reverse());
    await click(`${sheet} th[aria-sort=descending] button`);
    await wait(() => !!document.querySelector('dialog[open] th[aria-sort=ascending]'));
    assert.deepEqual(await run(fileOrder), ascending);
    const geometry = await run(() => {
      const dialog = document.querySelector('dialog[data-picker-sheet][open]');
      const near = (a, b) => Math.abs(a - b) < 1;
      const rect = node => node.getBoundingClientRect();
      const headers = [...dialog.querySelectorAll('th')].map(rect);
      const cells = [...dialog.querySelectorAll('tbody tr:first-child td')].map(rect);
      return { width: rect(dialog).width, height: rect(dialog).height, viewport: [innerWidth, innerHeight], tracks: headers.map((header, i) => [header.x, cells[i].x, header.width, cells[i].width]),
        aligned: headers.length === 3 && headers.every((header, i) => near(header.x, cells[i].x) && near(header.width, cells[i].width)) };
    });
    const ratio = width > 600 ? .7 : 1;
    assert(geometry.aligned && Math.abs(geometry.width - width * ratio) < 1 && Math.abs(geometry.height - geometry.viewport[1] * ratio) < 1, JSON.stringify(geometry));
    await shot(lang, width, 'instruction-picker');
    await click(`${sheet} button`, 'CHANGELOG.md');
    await click(`${sheet} button`, use);
    await wait(row => document.querySelector(`${row} input`)?.value === '/home/demo/CHANGELOG.md', row);
    await shot(lang, width, 'instruction-chosen');
    await open(true, true);
    assert.equal(await run(row => document.querySelector(`${row} input:not([readonly]):not([disabled])`)?.value, row), '/home/demo/AGENTS.md');
    assert.equal(await run((row, browse) => [...document.querySelectorAll(`${row} button`)].some(node => node.textContent.trim() === browse), row, browse), false);
    await shot(lang, width, 'instruction-remote');
  }
} finally {
  await cdp('Emulation.clearDeviceMetricsOverride');
  socket.close();
}
