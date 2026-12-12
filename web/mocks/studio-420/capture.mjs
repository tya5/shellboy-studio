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
          const section = (name, content, count) => `<section class="mock420-section"><div data-mock-group="${name}" ${count ? `data-count="${count}"` : ''}></div><div class="mock420-rows">${content}</div></section>`;
          const mark = name => document.querySelector(`#mock420-marks [data-status="${name}"]`).outerHTML;
          const icon = name => document.querySelector(`#mock420-marks [data-mock-icon="${name}"]`).innerHTML;
          const row = (leading, title, meta, action, { navigate = false, secondary } = {}) => {
            const tag = navigate ? 'a' : 'button';
            const destination = navigate ? 'href="#mock420-preview"' : 'type="button"';
            const accessory = secondary ? `<span data-mock-action="${secondary.glyph}" data-label="${secondary.label}"></span>` : '';
            return `<div class="mock420-row"><${tag} ${destination} class="mock420-target" aria-label="${title}: ${action}"><span class="mock420-leading">${leading}</span><span class="mock420-fact"><span class="mock420-title">${title}</span>${meta ? `<span class="mock420-meta">${meta}</span>` : ''}</span><span class="mock420-cue">${icon('list.openDetail')}</span></${tag}>${accessory}</div>`;
          };
          const disclosure = (glyph, label, contents, open = false) => `<details ${open ? 'open' : ''}><summary><span class="mock420-summary">${icon(glyph)} ${label}</span></summary><div class="mock420-details">${contents}</div></details>`;
          if (view === 'decisions') render.innerHTML = section('For you',
            row(mark('awaiting'), ask, `Child thread / ${children[0].title}`, 'Open in Inbox', { navigate: true }));
          if (view === 'activity') render.innerHTML = [
            section('Work', row(mark('running'), 'Run search tests', `Running · <code>${shell}</code>`, 'Open execution') +
              row(mark('waiting'), 'Queued message', 'Held by: Run search tests', 'Jump to message', { navigate: true, secondary: { glyph: 'output.openDetails', label: 'Open holding execution' } })),
            section('Direct children',
              row(mark('awaiting'), children[0].title, 'Awaiting you', 'Open child Thread', { navigate: true, secondary: { glyph: 'panel.reply_needed', label: 'Show Decisions' } }) +
              row(mark('error'), children[1].title, `Failed · ${children[1].excerpt}`, 'Open child Thread', { navigate: true }), 2),
          ].join('');
          if (view === 'thread') render.innerHTML = [
            section('Outputs & attachments', row(icon('artifact.text'), pages['artifact.list'][0].latest.title, 'Artifact / v1', 'Open artifact') + row(icon('panel.attachment'), 'query-samples.txt', 'Input attachment / Applied', 'Open attachment')),
            section('Usage', disclosure('panel.information', 'Usage & compactions', '<dl><dt>Conversation</dt><dd>Unavailable</dd><dt>Summary</dt><dd>Unavailable</dd></dl>')),
            section('Settings', disclosure('settings.applicationPanel', 'Thread settings', '<p>Instructions / General / Connections / Compaction</p>') + disclosure('work.command', 'Automation', `<dl><dt>${pages['service.list'][0].name}</dt><dd>Stopped</dd><dt>${pages['schedule.list'][0].description}</dt><dd>On</dd><dt>${pages['context.list'][0].name}</dt><dd>Command</dd></dl>`, true)),
          ].join('');
          root.replaceChildren(strip, render);
          for (const group of render.querySelectorAll('[data-mock-group]')) {
            window.mock420Group(group, group.dataset.mockGroup, group.dataset.count && Number(group.dataset.count));
          }
          for (const action of render.querySelectorAll('[data-mock-action]')) {
            window.mock420RowAction(action, action.dataset.mockAction, action.dataset.label);
          }
          render.addEventListener('click', event => { if (event.target.closest('a')) event.preventDefault(); });
          const sheetHeading = root.closest('dialog')?.querySelector('h2');
          window.mock420Tabs(strip, view, root.closest('dialog') ? 'sheet' : 'dock', sheetHeading);
        }, { view });
      }
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw Error(`Viewport overflow: ${size}/${view}`);
      if (view !== 'before' && await panel.getByRole('tab').count() !== 3) throw Error('Shared three-tab panel did not mount');
      const pageScope = view === 'before' ? panel : panel.getByRole('tabpanel');
      if (view !== 'before') {
        const typography = await pageScope.evaluate(el => {
          const label = el.querySelector('.group-label');
          const item = el.querySelector('.mock420-title');
          const ls = getComputedStyle(label), ts = getComputedStyle(item);
          const secondary = getComputedStyle(el.querySelector('.mock420-meta'));
          return { pass: parseFloat(ls.fontSize) < parseFloat(ts.fontSize) && ls.color === secondary.color && ls.color !== ts.color && ts.fontWeight === '500', label: [ls.fontSize, ls.fontWeight, ls.color], title: [ts.fontSize, ts.fontWeight, ts.color] };
        });
        if (!typography.pass) throw Error(`Group label is not distinct from content: ${size}/${view} ${JSON.stringify(typography)}`);
        const rowsOk = await pageScope.evaluate((el, phone) => {
          const actions = [...el.querySelectorAll('.mock420-row a,.mock420-row button')];
          return el.querySelectorAll('.mock420-target').length === el.querySelectorAll('.mock420-title').length
            && !el.querySelector('.mock420-target a,.mock420-target button,.mock420-meta a,.mock420-meta button')
            && actions.every(control => !!control.getAttribute('aria-label') && (!phone || control.getBoundingClientRect().height >= 44 && control.getBoundingClientRect().width >= 44));
        }, size === 'phone');
        if (!rowsOk) throw Error(`Invalid row target or secondary action: ${size}/${view}`);
        if (await pageScope.getByText('None', { exact: true }).count() || await pageScope.getByRole('heading', { name: 'Thread requests' }).count()) throw Error(`Rendered known-empty group: ${size}/${view}`);
        const overlap = await panel.locator('[role=tab]').evaluateAll(tabs => tabs.some(tab => {
          const label = tab.querySelector('.panel-tab-label');
          const badge = tab.querySelector('.panel-tab-count-slot .panel-tab-count');
          if (!label || !badge || !label.getClientRects().length || !badge.getClientRects().length) return false;
          const a = label.getBoundingClientRect(), b = badge.getBoundingClientRect();
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        }));
        if (overlap) throw Error(`Tab badge overlaps label: ${size}/${view}`);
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
