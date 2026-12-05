import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchChrome } from '../../../tools/chrome-pipe.mjs';
import { waitForCondition } from '../../../web/test-support/wait-for-condition.mjs';

const out = process.env.SHOTS_DIR;
assert(out, 'Set SHOTS_DIR to an existing output directory');
const base = process.env.PREVIEW_URL ?? 'http://127.0.0.1:49302/docs/design/302-storage-structure/';
const profile = await mkdtemp(join(tmpdir(), 'studio302-chrome-'));
const browser = launchChrome(process.env.CHROME ?? 'google-chrome', profile);
try {
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  async function evaluate(fn, ...args) {
    const { result, exceptionDetails } = await call('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true,
    });
    if (exceptionDetails) throw Error(result.description ?? JSON.stringify(exceptionDetails));
    return result.value;
  }
  for (const [width, height] of [[1440, 1190], [390, 1840]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width === 390 });
    await call('Emulation.setTouchEmulationEnabled', { enabled: width === 390 });
    for (const lang of ['en', 'ja']) {
      const url = new URL(base);
      url.searchParams.set('lang', lang);
      url.hash = '/analytics/storage';
      const { errorText } = await call('Page.navigate', { url: url.href });
      assert(!errorText, errorText);
      await waitForCondition(`${lang} Storage facts visible at ${width}px`, () => {
        browser.check();
        return evaluate((url, lang, width) => {
          if (location.href !== url || document.documentElement.lang !== lang || innerWidth !== width || document.fonts.status !== 'loaded') return false;
          const expected = window.storageCaptureFacts;
          if (!expected) return false;
          const section = [...document.querySelectorAll('section')].find(node => node.getAttribute('aria-label') === expected.section);
          if (!section) return false;
          const scroller = section.closest(width === 390 ? '.subview' : '.subview-main');
          if (!scroller || scroller.scrollWidth - scroller.clientWidth > 1) return false;
          const screen = scroller.getBoundingClientRect();
          const visible = node => {
            if (!node) return false;
            const box = node.getBoundingClientRect();
            return box.height > 0 && box.top >= screen.top && box.bottom <= screen.bottom;
          };
          const headings = [...section.querySelectorAll('h4')];
          const labels = [...section.querySelectorAll('dt')];
          return expected.headings.every(text => visible(headings.find(node => node.textContent.trim() === text))) &&
            section.innerText.includes(expected.subtotal) && expected.facts.every(([label, value]) => {
              const term = labels.find(node => node.textContent.trim() === label);
              const amount = term?.nextElementSibling;
              return visible(term) && visible(amount) && amount.innerText.trim().startsWith(value);
            });
        }, url.href, lang, width);
      }, { timeout: 15000, interval: 50 });
      const { data } = await call('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const file = `after-${lang}-${width}.png`;
      await writeFile(join(out, file), Buffer.from(data, 'base64'));
      console.log(`${file}: database breakdown and disk headroom visible, no horizontal overflow`);
    }
  }
} finally {
  try { await browser.close(); } finally { await rm(profile, { recursive: true, force: true, maxRetries: 3 }); }
}
