import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.env.PLAYWRIGHT_ROOT ?? '.', 'package.json'));
const { chromium } = require('playwright-core');
const css = await readFile(new URL('./trials.css', import.meta.url), 'utf8');
const dir = new URL('./images/', import.meta.url);
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [size, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
    for (const trial of ['before', 'focus', 'monitor', 'lanes', 'lanes-log']) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: size === 'phone', deviceScaleFactor: 1 });
      await page.goto('http://127.0.0.1:4418/');
      await page.getByText('The storage review is complete.', { exact: false }).waitFor({ timeout: 10000 });
      await page.locator('[data-work-heading]').waitFor({ timeout: 10000 });
      if (trial !== 'before') {
        if (trial === 'focus' && size === 'desktop') await page.locator('.shell-toggle-sidebar').click();
        await page.addStyleTag({ content: css });
        await page.evaluate(({ trial, size }) => {
          const mode = trial.startsWith('lanes') ? 'lanes' : trial;
          document.documentElement.dataset.trial = mode;
          const html = (markup) => {
            const template = document.createElement('template');
            template.innerHTML = markup.trim();
            return template.content.firstElementChild;
          };
          const header = document.querySelector('.conversation-header');
          const convo = document.querySelector('.convo');
          const work = document.querySelector('.conversation-row.steps');
          const toolbar = html(`<div class="trial-actions"><button class="trial-button">${mode === 'focus' ? 'Thread info' : 'Thread details'}</button></div>`);
          header.append(toolbar);
          const testResult = (open = false) => `<div class="trial-log"><details ${open ? 'open' : ''}><summary><strong>Search tests</strong><span class="trial-outcome">Passed</span></summary><code>cargo test history::search<br>12 tests passed</code></details></div>`;
          if (mode === 'focus') {
            work.replaceChildren(html(`<div class="trial-work-box">${testResult()}</div>`));
            return;
          }
          if (mode === 'monitor') {
            work.replaceChildren(html('<div class="trial-work-box trial-kicker">1 tool result in Activity</div>'));
            if (size === 'desktop') convo.after(html(`<aside class="trial-monitor" aria-label="Activity"><span class="trial-kicker">Thread activity</span><h2>Running tools</h2><p>Latest result</p>${testResult(true)}</aside>`));
            else convo.prepend(html('<section class="trial-strip"><span class="trial-current">Running tools</span><button class="trial-button">Activity · 1 result</button></section>'));
            if (size === 'phone') convo.lastElementChild.before(html(`<aside class="trial-monitor" aria-label="Activity preview"><h2>Latest activity</h2>${testResult()}</aside>`));
            return;
          }
          const log = trial === 'lanes-log';
          convo.prepend(html(`<nav class="trial-tabs" aria-label="Thread views"><button aria-selected="${!log}">Conversation</button><button aria-selected="${log}">Activity</button><button class="trial-context">Messages</button></nav>`));
          work.replaceChildren(html('<div class="trial-work-box trial-kicker">Search tests passed · see Activity</div>'));
          if (log) {
            for (const child of [...convo.children]) if (!child.classList.contains('trial-tabs')) child.hidden = true;
            convo.append(html(`<section class="trial-ledger"><span class="trial-kicker">Improve history search</span><h2>Activity</h2><p>Running tools · 1 recorded result</p>${testResult(true)}</section>`));
          }
        }, { trial, size });
      }
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error(`viewport overflow: ${trial}/${size}`);
      const bounds = await page.evaluate(() => {
        const widthOf = selector => Math.round(document.querySelector(selector)?.getBoundingClientRect().width ?? 0);
        return { conversation: widthOf('.convo'), sidebar: widthOf('#thread-sidebar'), composer: widthOf('.composer-root'), activity: widthOf('.trial-monitor') };
      });
      if (trial === 'lanes-log' && bounds.composer !== 0) throw Error(`Activity tab still shows the composer: ${size}`);
      console.log(trial, size, bounds);
      await page.screenshot({ path: new URL(`${trial}-${size}.png`, dir).pathname });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
