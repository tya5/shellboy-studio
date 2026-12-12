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
        await page.locator('#mock420-marks').waitFor({ state: 'attached' });
        await page.addStyleTag({ content: css });
        await page.evaluate(({ view }) => {
          const { ask, shell, children, pages } = window.mock420;
          const root = document.querySelector('#conversation-right-panel');
          const strip = document.createElement('div');
          const render = document.createElement('div');
          render.className = 'mock420-page';
          render.setAttribute('role', 'tabpanel');
          render.id = `panel-page-${view}`;
          render.setAttribute('aria-labelledby', `panel-tab-${view}`);
          // The interpolated values are fixed synthetic fixture literals, never owner text.
          const childChip = document.querySelector('#mock420-marks .children-chip').outerHTML;
          const section = (name, content, count) => `<section class="mock420-section"><h3>${name}${count === 2 ? childChip : ''}</h3>${content}</section>`;
          const link = label => `<a class="nav-link mock420-link" href="#">${label}</a>`;
          const mark = name => document.querySelector(`#mock420-marks [data-status="${name}"]`).outerHTML;
          const row = (title, meta, state = '', code = false) => `<div class="mock420-row"><div class="mock420-line"><strong>${title}</strong>${state}</div>${meta ? `<${code ? 'code' : 'small'}>${meta}</${code ? 'code' : 'small'}>` : ''}</div>`;
          const disclosure = (label, contents, open = false) => `<details ${open ? 'open' : ''}><summary>${label}</summary><div class="mock420-details">${contents}</div></details>`;
          if (view === 'decisions') render.innerHTML = [
            section('For you', `<div class="mock420-row"><strong>${ask}</strong><small>Child thread / ${children[0].title}</small>${link('Open in Inbox')}</div>`),
            section('Thread requests', '<small>None</small>'),
          ].join('');
          if (view === 'activity') render.innerHTML = [
            section('Work', row('Run search tests', shell, mark('running'), true) + link('Open execution') +
              row('Queued message', `Held by: ${link('Run search tests')}`, mark('waiting')) + link('Jump to message')),
            section('Direct children',
              row(children[0].title, '', mark('awaiting')) + link('Decisions') +
              row(children[1].title, children[1].excerpt, mark('error')), 2),
          ].join('');
          if (view === 'thread') render.innerHTML = [
            section('Outputs & attachments', row(pages['artifact.list'][0].latest.title, 'Artifact / v1') + row('query-samples.txt', 'Input attachment / Applied')),
            section('Usage', disclosure('Usage & compactions', '<dl><dt>Conversation</dt><dd>Unavailable</dd><dt>Summary</dt><dd>Unavailable</dd><dt>Recent compactions</dt><dd>None</dd></dl>')),
            section('Settings', disclosure('Thread settings', '<p>Instructions / General / Connections / Compaction</p>') + disclosure('Automation', `<dl><dt>${pages['service.list'][0].name}</dt><dd>Stopped</dd><dt>${pages['schedule.list'][0].description}</dt><dd>On</dd><dt>${pages['context.list'][0].name}</dt><dd>Command</dd></dl>`, true)),
          ].join('');
          root.replaceChildren(strip, render);
          const sheetHeading = root.closest('dialog')?.querySelector('h2');
          window.mock420Tabs(strip, view, root.closest('dialog') ? 'sheet' : 'dock', sheetHeading);
        }, { view });
      }
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error(`Viewport overflow: ${size}/${view}`);
      if (view !== 'before' && await panel.getByRole('tab').count() !== 3) throw Error('Shared three-tab panel did not mount');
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
