import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.env.PLAYWRIGHT_ROOT ?? '.', 'package.json'));
const { chromium } = require('playwright-core');
const css = await readFile(new URL('./panel.css', import.meta.url), 'utf8');
const output = new URL('./images/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [size, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
    for (const view of ['before', 'decisions', 'activity', 'thread']) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: size === 'phone', reducedMotion: 'reduce' });
      await page.goto('http://127.0.0.1:4420/');
      await page.getByText('The query path is mapped.', { exact: false }).waitFor({ timeout: 10000 });
      if (size === 'phone') await page.locator('.shell-toggle-phone-header').click();
      const panel = page.locator('#conversation-right-panel');
      await panel.getByText('Nightly search check').waitFor({ timeout: 10000 });
      if (await panel.getByRole('tab').count() !== 6) throw Error('Baseline is not the current six-tab panel');
      if (view !== 'before') {
        await page.addStyleTag({ content: css });
        await page.evaluate(({ view }) => {
          const { ask, shell, children, pages } = window.mock420;
          const root = document.querySelector('#conversation-right-panel');
          const strip = document.createElement('nav');
          strip.className = 'mock420-tabs';
          strip.setAttribute('role', 'tablist');
          strip.setAttribute('aria-label', 'Thread panel');
          for (const label of ['Decisions', 'Activity', 'Thread']) {
            const button = document.createElement('button');
            button.setAttribute('role', 'tab');
            button.setAttribute('aria-selected', String(label.toLowerCase() === view));
            button.textContent = label;
            if (label === 'Decisions') button.insertAdjacentHTML('beforeend', '<span class="mock420-count">1</span>');
            strip.append(button);
          }
          const render = document.createElement('div');
          render.className = 'mock420-page';
          render.setAttribute('role', 'tabpanel');
          render.setAttribute('aria-label', view[0].toUpperCase() + view.slice(1));
          // The interpolated values are fixed synthetic fixture literals, never owner text.
          const section = (name, content) => `<section class="mock420-section"><h3>${name}</h3>${content}</section>`;
          const action = (label, classes = '') => `<button class="btn ${classes}">${label}</button>`;
          const row = (title, hint, badge = '') => `<div class="mock420-row"><div class="mock420-line"><strong>${title}</strong>${badge ? `<small>${badge}</small>` : ''}</div><small>${hint}</small></div>`;
          const disclosure = (label, contents, open = false) => `<details class="mock420-row" ${open ? 'open' : ''}><summary>${label}</summary>${contents}</details>`;
          if (view === 'decisions') render.innerHTML = [
            section('For you', `<small>This Thread and its direct children</small><div class="mock420-row"><small>Direct child: ${children[0].title}</small><p>${ask}</p>${action('Open in Inbox')}</div>`),
            section('Thread requests', '<small>Received and sent by this Thread, excluding requests already listed above.</small><p>No other open requests</p>'),
          ].join('');
          if (view === 'activity') render.innerHTML = [
            section('Now', '<p>Running tools</p>'),
            section('Running', row('Run search tests', shell, 'Foreground') + action('Open execution')),
            section('Queued message', '<small>Held by the foreground shell.</small>' + action('Jump to queued message', 'mock420-jump')),
            section('Direct children <span class="mock420-count">2</span>',
              row(children[0].title, 'Human request pending. See Decisions.', 'Waiting') +
              row(children[1].title, children[1].excerpt, 'Failed')),
          ].join('');
          if (view === 'thread') render.innerHTML = [
            section('Outputs & attachments', row(pages['artifact.list'][0].latest.title, 'Registered artifact', 'v1') + row('query-samples.txt', 'Input attachment', 'Applied')),
            section('Usage', disclosure('Usage and recent compactions', '<p>Conversation usage, summary usage, and the latest three compactions</p>')),
            section('Settings', disclosure('Thread settings', '<p>Instructions, General, Connections, Compaction</p>') + disclosure('Automation', `<p>${pages['service.list'][0].name} <small>Service · stopped</small></p><p>${pages['schedule.list'][0].description} <small>Schedule · on</small></p><p>${pages['context.list'][0].name} <small>Context command</small></p>`, true)),
          ].join('');
          root.replaceChildren(strip, render);
          const sheetHeading = root.closest('dialog')?.querySelector('h2');
          if (sheetHeading) sheetHeading.textContent = 'Thread panel';
        }, { view });
      }
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error(`Viewport overflow: ${size}/${view}`);
      const pageScope = view === 'before' ? panel : panel.getByRole('tabpanel');
      if (view !== 'before') {
        const end = await pageScope.locator('section').last().boundingBox();
        if (!end || end.y + end.height > height + 1) throw Error(`Last section clipped: ${size}/${view} ${JSON.stringify(end)}`);
      }
      console.log(size, view, await pageScope.evaluate(el => ({ height: el.clientHeight, scroll: el.scrollHeight })));
      await page.screenshot({ path: new URL(`${view}-${size}.png`, output).pathname });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
