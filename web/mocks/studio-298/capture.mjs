import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { launchChrome } from '../../../tools/chrome-pipe.mjs';
import { waitForCondition } from '../../test-support/wait-for-condition.mjs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const out = process.argv[2];
if (!out) throw new Error('Usage: node capture.mjs OUTPUT_DIRECTORY');
mkdirSync(out, { recursive: true });
const base = process.env.MOCK_URL;
const chrome = process.env.CHROME_BIN;
assert(base && chrome, 'Set MOCK_URL and CHROME_BIN');
const profile = mkdtempSync(join(tmpdir(), 'studio-picker-'));
let browser, sessionId;
const cdp = (method, params = {}) => browser.call(method, params, sessionId);
async function run(fn, ...args) {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', {
    expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
  });
  if (exceptionDetails) throw Error(result.description ?? JSON.stringify(exceptionDetails));
  return result.value;
}
const watchdog = { timeout: 7000, interval: 100 };
function inspect(fn, selector, text) {
  return run(`(selector, text) => {
    const el = [...document.querySelectorAll(selector)].find(el =>
      !el.disabled && el.getClientRects().length && (text === null || el.textContent.trim() === text));
    return el ? (${fn})(el) : false;
  }`, selector, text ?? null);
}
async function click(selector, text) {
  await waitForCondition(`available ${text ?? selector}`, () => {
    browser.check();
    return inspect(() => true, selector, text);
  }, watchdog);
  await inspect(el => el.scrollIntoView({ block: 'nearest' }), selector, text);
  const point = await waitForCondition(`hit-testable ${text ?? selector}`, () => {
    browser.check();
    return inspect(el => {
      const rect = el.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      return el.contains(document.elementFromPoint(x, y)) && { x, y };
    }, selector, text);
  }, watchdog);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
}
async function enter(selector, text) {
  await waitForCondition(`available ${text ?? selector}`, () => {
    browser.check();
    return inspect(() => true, selector, text);
  }, watchdog);
  await inspect(el => el.focus(), selector, text);
  await waitForCondition(`focused ${text ?? selector}`, () => {
    browser.check();
    return inspect(el => document.activeElement === el, selector, text);
  }, watchdog);
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}
async function go(screen, lang, width, after, remote = false) {
  const url = `${base}?screen=${screen}&lang=${lang}&width=${width}${after ? '&after' : ''}${remote ? '&remote' : ''}`;
  await cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
  await cdp('Page.navigate', { url });
  await waitForCondition('Picker page mounted', () => {
    browser.check();
    return run(url => location.href === url && !!document.querySelector('.view'), url);
  }, watchdog);
  await run(async () => { await document.fonts.ready; });
  assert.equal(await run(() => innerWidth), width);
}
async function shot(lang, width, tag) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true });
  writeFileSync(join(out, `${lang}-${width}-${tag}.png`), Buffer.from(data, 'base64'));
  console.log(lang, width, tag);
}
const row = '[data-setting-id="thread.agents"]';
const sheet = 'dialog[data-picker-sheet][open]';
const fileOrder = () => [...document.querySelectorAll('dialog[open] [data-picker-result]')]
  .filter(node => node.getClientRects().length && node.textContent.trim().endsWith('.md')).map(node => node.textContent.trim());
try {
  browser = launchChrome(chrome, profile);
  ({ sessionId } = await browser.attachStartupPage());
  for (const lang of ['en', 'ja']) for (const width of [1440, 390]) {
    let browse, change;
    async function open(after, remote = false) {
      await go('instruction', lang, width, after, remote);
      [browse, change] = await run(() => ['picker.browse', 'threadSettings.change'].map(key => window.pickerFixtureText(key)));
      if (width === 390) await click('.phone-panel-footer .shell-toggle-panel');
      await click(`${row} button`, change);
    }
    await open(false);
    assert.equal(await run((row, browse) => [...document.querySelectorAll(`${row} button`)].some(node => node.textContent.trim() === browse), row, browse), false);
    await shot(lang, width, 'instruction-before');
    await open(true);
    await click(`${row} button`, browse);
    await waitForCondition('instruction file visible', () => {
      browser.check();
      return run(() => [...document.querySelectorAll('dialog[open] [data-picker-result]')].some(node => node.textContent.trim() === 'AGENTS.md'));
    }, watchdog);
    const ascending = await run(fileOrder);
    assert(ascending.length > 1);
    await click(`${sheet} th[aria-sort=ascending] button`);
    await waitForCondition('descending sort selected', () => {
      browser.check();
      return run(() => !!document.querySelector('dialog[open] th[aria-sort=descending]'));
    }, watchdog);
    assert.deepEqual(await run(fileOrder), [...ascending].reverse());
    await click(`${sheet} th[aria-sort=descending] button`);
    await waitForCondition('ascending sort selected', () => {
      browser.check();
      return run(() => !!document.querySelector('dialog[open] th[aria-sort=ascending]'));
    }, watchdog);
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
    await enter(`${sheet} button[data-picker-result]`, 'guides');
    await waitForCondition('guides folder opened', () => {
      browser.check();
      return run(() => document.querySelector('dialog [aria-current=location]')?.textContent === '/home/demo/guides');
    }, watchdog);
    await enter(`${sheet} button[data-picker-result]`, 'REFERENCE.md');
    await waitForCondition('selected path filled', () => {
      browser.check();
      return run(row => document.querySelector(`${row} input`)?.value === '/home/demo/guides/REFERENCE.md', row);
    }, watchdog);
    await waitForCondition('Browse focus restored', () => {
      browser.check();
      return run((row, browse) => document.activeElement?.closest(row) && document.activeElement.textContent.trim() === browse, row, browse);
    }, watchdog);
    await shot(lang, width, 'instruction-chosen');
    await open(true, true);
    assert.equal(await run(row => document.querySelector(`${row} input:not([readonly]):not([disabled])`)?.value, row), '/home/demo/AGENTS.md');
    assert.equal(await run((row, browse) => [...document.querySelectorAll(`${row} button`)].some(node => node.textContent.trim() === browse), row, browse), false);
    await shot(lang, width, 'instruction-remote');
  }
} finally {
  try { await browser?.close(); } finally { rmSync(profile, { recursive: true, force: true }); }
}
