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
async function fill(selector, value) {
  await run((selector, value) => {
    const input = document.querySelector(selector);
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, selector, value);
}
const visibleButton = (label) => [...document.querySelectorAll('button')].some(button => button.getClientRects().length && button.textContent.trim() === label);
const keyCodes = { ArrowDown: 40, Enter: 13, Tab: 9 };
async function key(key) {
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: keyCodes[key], ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
}
const path = '/home/demo/AGENTS.md';
const pointer = 'agent-guide.md';
try {
  for (const lang of ['en', 'ja']) for (const width of [1440, 390]) {
    const ja = lang === 'ja';
    const browse = ja ? 'Core のパソコンを参照' : 'Browse the Core computer';
    const use = ja ? '使う' : 'Use';
    const newLabel = ja ? '新規' : 'New';
    const threadList = ja ? 'スレッド一覧を開く' : 'Open thread list';
    for (const screen of ['guide', 'instruction', 'thread']) {
      async function prepare(after, remote = false) {
        await go(screen, lang, width, after, remote);
        if (screen === 'instruction' && width === 390) await click('.phone-panel-footer .shell-toggle-panel');
        if (screen === 'thread' && width === 390) await click('button[aria-label=' + JSON.stringify(threadList) + ']');
        const ready = screen === 'guide' ? pointer : screen === 'instruction' ? path : newLabel;
        await wait((screen, ready) => screen === 'thread' ? [...document.querySelectorAll('#thread-sidebar button')].some(b => b.getAttribute('aria-label') === ready && b.getClientRects().length) : document.body.innerText.includes(ready), screen, ready);
        if (screen !== 'thread') await run(ready => [...document.querySelectorAll('code,span')].find(el => el.textContent.includes(ready) && el.getClientRects().length)?.scrollIntoView({block:'center'}), ready);
        if (screen === 'thread' && after) await click(`#thread-sidebar button[aria-label=${JSON.stringify(newLabel)}]`);
      }
      await prepare(false);
      await shot(lang, width, `${screen}-before`);
      await prepare(true);
      if (screen !== 'thread') {
        const anchor = `[href="#mock-preview-${screen}"]`;
        await wait(anchor => !!document.querySelector(anchor), anchor);
        await shot(lang, width, `${screen}-after`);
        await click(anchor);
        await wait(() => !!document.querySelector('dialog[open] .artifact-preview h1') && !!document.querySelector('dialog[open] .artifact-preview strong'));
        assert(await run(() => !document.querySelector('.artifact-preview textarea, .artifact-preview [contenteditable]')));
        await shot(lang, width, `${screen}-markdown`);
        await click('dialog[open] .work-sheet-actions button', ja ? '閉じる' : 'Close');
        await wait(anchor => document.activeElement.matches(anchor), anchor);
      }
      if (screen === 'thread') await shot(lang, width, 'thread-after');
      await click('button', browse);
      const first = screen === 'thread' ? 'atlas' : 'guides';
      await wait(first => document.activeElement?.textContent.trim() === first, first);
      assert.equal(await run(() => document.activeElement.closest('dialog[open]').innerText.includes('AGENTS.md')), screen === 'instruction');
      if (screen === 'instruction') {
        const toggle = `dialog[open] [role=switch]`;
        await click(toggle);
        await wait(() => !!document.querySelector('dialog[open] [role=switch][aria-checked=true]') && [...document.querySelectorAll('[data-picker-result]')].some(row => row.textContent.trim() === '.studio'));
        await click(toggle);
        const header = `dialog[open] th[aria-sort] button`;
        const visibleFiles = () => [...document.querySelectorAll('dialog[open] [data-picker-result]')].filter(row => row.getClientRects().length && row.textContent.trim().endsWith('.md')).map(row => row.textContent.trim());
        const ascending = await run(visibleFiles);
        assert(ascending.length > 1, 'Sort witness needs multiple Markdown rows');
        await click(header);
        await wait(() => !!document.querySelector('dialog[open] th[aria-sort=descending]'));
        assert.deepEqual(await run(visibleFiles), [...ascending].reverse());
        await click(header);
        await wait(() => !!document.querySelector('dialog[open] th[aria-sort=ascending]'));
        assert.deepEqual(await run(visibleFiles), ascending);
        await run(first => [...document.querySelectorAll('[data-picker-result]')].find(row => row.textContent.trim() === first).focus(), first);
      }
      await shot(lang, width, `${screen}-picker`);
      if (screen === 'instruction') {
        const geometry = await run(() => {
          const sheet = document.querySelector('dialog[data-picker-sheet][open]');
          const rect = node => node.getBoundingClientRect();
          const near = (a,b) => Math.abs(a-b)<1;
          const results = sheet.querySelector('[data-picker-layout] > div');
          const headers = [...results.querySelectorAll('th')].map(rect);
          const cells = [...results.querySelectorAll('tbody tr:first-child td')].map(rect);
          const touch = parseFloat(getComputedStyle(sheet).getPropertyValue('--size-touch'));
          return {
            sheet: near(rect(sheet).width,innerWidth*(innerWidth>600?.7:1)) && near(rect(sheet).height,innerHeight*(innerWidth>600?.7:1)),
            aligned: headers.length===3 && headers.every((header,i)=>near(header.x,cells[i].x)&&near(header.width,cells[i].width)),
            tracks: near(headers[1].width,touch*2) && near(headers[2].width,touch*1.5),
            scroll: results.scrollHeight>results.clientHeight && rect(results).bottom<rect(sheet.querySelector('footer')).top,
          };
        });
        assert(Object.values(geometry).every(Boolean), JSON.stringify(geometry));
      }
      if (lang === 'en' && width === 1440 && screen === 'instruction') {
        await cdp('Emulation.setTouchEmulationEnabled', {enabled:true,maxTouchPoints:1});
        try {
          await wait(() => matchMedia('(any-pointer:coarse)').matches);
          const tallEnough = await run(() => {
            const sheet = document.querySelector('dialog[data-picker-sheet][open]');
            const touch = parseFloat(getComputedStyle(sheet).getPropertyValue('--size-touch'));
            const rows = [...sheet.querySelectorAll('[data-picker-layout] .panel-list-main')];
            return innerWidth===1440 && rows.some(row=>row.closest('details')) && rows.some(row=>row.matches('[data-picker-result]'))
              && rows.every(row=>row.getBoundingClientRect().height>=touch);
          });
          assert(tallEnough, 'Wide coarse-pointer Places and result rows must retain the shared touch minimum');
        } finally {
          await cdp('Emulation.setTouchEmulationEnabled', {enabled:false});
        }
        await run(() => {
          const sheet = document.querySelector('dialog[data-picker-sheet][open]');
          const box = selector => sheet.querySelector(selector).getBoundingClientRect();
          const bounds = sheet.getBoundingClientRect();
          const header = box('.work-sheet-head');
          const places = box('[data-picker-layout] > details');
          const results = box('[data-picker-layout] > div');
          const row = box('[data-picker-result]');
          const columns = [...sheet.querySelectorAll('th')].map(th => th.getBoundingClientRect());
          const footer = box('footer');
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.dataset.pickerRedline = '';
          svg.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
          svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1';
          const line = (x1,y1,x2,y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#b5201e" stroke-dasharray="4 3"/>`;
          const text = (x,y,label) => `<text x="${x}" y="${y}" fill="#a21b1b" stroke="white" stroke-width="4" paint-order="stroke" font-family="monospace" font-size="13">${label}</text>`;
          svg.innerHTML = line(header.left, header.top, header.left, footer.bottom)
            + text(header.left + 5, header.top - 5, 'space-24 inset / one left edge')
            + text(bounds.right - 158, header.top - 5, '70vw × 70dvh')
            + line(places.left, places.bottom - 14, places.right, places.bottom - 14)
            + text(places.left + 5, places.bottom - 18, '5 × size-control')
            + line(places.right, results.top, results.left, results.top)
            + text(results.left + 5, results.top - 4, 'space-16 Places gutter')
            + line(row.right - 2, row.top, row.right - 2, row.bottom)
            + text(row.right - 112, row.bottom - 3, 'size-control')
            + columns.map((col,i) => line(col.left,col.top,col.left,results.bottom)
              + text(col.left+4,col.bottom+14,['Name: flexible','2 × touch','1.5 × touch'][i])).join('')
            + line(footer.left, footer.top, footer.right, footer.top)
            + text(footer.left + 4, footer.top - 4, 'line + space-12 footer inset');
          sheet.append(svg);
        });
        await shot(lang, width, 'picker-redline');
        await run(() => document.querySelector('[data-picker-redline]').remove());
      }

      if (screen !== 'thread') {
        const input = 'dialog[data-picker-sheet][open] input';
        const prefix = screen === 'guide' ? '/home/demo/gui' : '/home/demo/AG';
        const completed = screen === 'guide' ? '/home/demo/guides' : path;
        await fill(input, prefix);
        await wait((input, prefix, completed) => document.querySelector(input)?.value === prefix && [...document.querySelectorAll('[data-picker-completions] button')].some(button => button.textContent.trim() === completed), input, prefix, completed);
        if (width === 390) await click('dialog[open] summary', ja ? '場所' : 'Places');
        await shot(lang, width, `${screen}-completion`);
        await fill(input, '/home/demo');
        await key('Enter');
        if (width === 390) await click('dialog[open] summary', ja ? '場所' : 'Places');
        await run(first => [...document.querySelectorAll('dialog[open] [data-picker-result]')].find(b => b.textContent.trim() === first).focus(), first);
      }
      if (screen === 'instruction') {
        await key('ArrowDown'); await key('ArrowDown');
        assert.equal(await run(() => document.activeElement.textContent.trim()), 'AGENTS.md');
        await click('dialog[open] button', 'AGENTS.md');
        await wait(path => [...document.querySelectorAll('dialog[open] [role=status]')].some(el => el.textContent === path), '/home/demo/AGENTS.md');
        await shot(lang, width, 'instruction-selected');
        await run(() => [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'AGENTS.md').focus());
        await key('Enter');
        await wait(() => !document.querySelector('dialog[data-picker-sheet][open]'));
      } else {
        await key('Enter');
        const child = screen === 'thread' ? '/home/demo/projects/atlas' : '/home/demo/guides';
        await wait(child => document.activeElement.closest('dialog')?.querySelector('code')?.textContent === child, child);
        await click('dialog[open] nav button', screen === 'thread' ? 'projects' : 'demo');
        await wait(first => document.activeElement.textContent.trim() === first, first);
        await key('Enter');
        await click('dialog[open] button', use);
      }
      const chosen = screen === 'thread' ? '/home/demo/projects/atlas' : screen === 'guide' ? '/home/demo/guides' : path;
      await wait((chosen, browse) => [...document.querySelectorAll('input')].some(input => input.value === chosen && !input.readOnly) && document.activeElement.textContent.trim() === browse, chosen, browse);
      await shot(lang, width, `${screen}-chosen`);
      await prepare(true, true);
      await wait(() => [...document.querySelectorAll('.form-field-help')].some(el => /another computer|別のパソコン/.test(el.textContent) && !!el.parentElement.querySelector('input:not([readonly]):not([disabled])')));
      assert(await run(browse => ![...document.querySelectorAll('button')].some(b => b.textContent.trim() === browse), browse));
      await run(() => [...document.querySelectorAll('.form-field-help')].find(el => /another computer|別のパソコン/.test(el.textContent)).scrollIntoView({block:'center'}));
      await shot(lang, width, `${screen}-remote`);
    }
    const trigger = `button[aria-label=${JSON.stringify(ja ? '画像を添付' : 'Attach images')}]`;
    const device = ja ? 'この端末から' : 'From this device';
    const core = ja ? 'Core のマシンから' : 'From the Core machine';
    const choose = ja ? 'パスで添付' : 'Attach by path';
    await go('composer', lang, width, false);
    await wait(trigger => !!document.querySelector(trigger), trigger);
    await shot(lang, width, 'composer-before');
    await go('composer', lang, width, true);
    await click(trigger);
    await wait(() => !!document.querySelector('[role=menu]'));
    await shot(lang, width, 'composer-after');
    await run(() => document.querySelector('input[type=file]').addEventListener('click', event => {
      event.preventDefault(); document.documentElement.dataset.devicePicker = 'opened';
    }, { once: true }));
    await click('[role=menuitem]', device);
    await wait(() => document.documentElement.dataset.devicePicker === 'opened');
    await click(trigger);
    await click('[role=menuitem]', core);
    await wait(() => document.activeElement?.textContent.trim() === 'guides');
    await shot(lang, width, 'composer-picker');
    await click('dialog[open] button', 'palette.png');
    await click('dialog[open] button', choose);
    const staged = '/home/demo/palette.png';
    const thumbnail = `.image-thumbnail-strip [role=img][aria-label=${JSON.stringify(staged)}]`;
    await wait(selector => !!document.querySelector(selector) && !document.querySelector('dialog[open]'), thumbnail);
    await shot(lang, width, 'composer-chosen');
    await click(`.image-thumbnail-strip button[aria-label*=${JSON.stringify(staged)}]`);
    await wait((thumbnail, trigger) => !document.querySelector(thumbnail) && document.activeElement.matches(trigger), thumbnail, trigger);
    await go('composer', lang, width, true, true);
    await click(trigger);
    const unavailable = '[role=menuitem][aria-disabled=true]';
    await wait((selector, core, device) => {
      const item = document.querySelector(selector);
      return item?.innerText.includes(core) && /another computer|別のパソコン/.test(item.innerText)
        && [...document.querySelectorAll('[role=menuitem]:not([aria-disabled=true])')].some(el => el.textContent.trim() === device);
    }, unavailable, core, device);
    await click(unavailable);
    await run(selector => document.querySelector(selector).focus(), unavailable);
    await key('Enter');
    assert(await run(selector => !!document.querySelector(selector) && !document.querySelector('dialog[open]'), unavailable));
    await shot(lang, width, 'composer-remote');
    await run(() => document.querySelector('input[type=file]').addEventListener('click', event => {
      event.preventDefault(); document.documentElement.dataset.devicePicker = 'opened';
    }, { once: true }));
    await click('[role=menuitem]', device);
    await wait(() => document.documentElement.dataset.devicePicker === 'opened');
    for (const screen of ['parent', 'model']) for (const after of [false, true]) {
      await go(screen, lang, width, after);
      if (screen === 'parent') {
        await click(`[data-conversation-header] button[aria-label=${JSON.stringify(ja ? 'スレッド行メニュー' : 'Thread row menu')}]`);
        await click('[role=menuitem]', ja ? '親を設定' : 'Set parent');
      } else {
        await click(after ? 'button[data-mock-model-trigger]' : 'button.model-picker-anchor, .model-picker-anchor button');
      }
      if (after) {
        const panel = 'dialog[data-picker-sheet][open]';
        const candidate = screen === 'parent' ? 'Review query path' : 'local / mock-small';
        const excluded = screen === 'parent' ? 'Wait for the nightly build' : 'local / mock-large';
        const opener = screen === 'parent' ? '[data-conversation-header] button[aria-haspopup=menu]' : 'button[data-mock-model-trigger]';
        await wait((panel, excluded) => [...document.querySelectorAll(`${panel} button`)].some(b => b.textContent.trim() === excluded), panel, excluded);
        await shot(lang, width, `${screen}-after`);
        if (screen === 'parent') {
          assert.equal(await run(visibleButton, 'Late fixture result'), false);
          await fill(`${panel} input`, 'Late fixture result');
          await wait(visibleButton, 'Late fixture result');
        } else {
          await run(opener => document.querySelector(opener).addEventListener('mock-model-chosen', () => { document.body.dataset.modelChoice = 'chosen'; }), opener);
        }
        await fill(`${panel} input`, candidate);
        await wait((panel, candidate, excluded) => {
          const labels = [...document.querySelectorAll(`${panel} button`)].map(b => b.textContent.trim());
          return labels.includes(candidate) && !labels.includes(excluded);
        }, panel, candidate, excluded);
        await click(`${panel} button`, candidate);
        await wait((panel, candidate) => document.querySelector(`${panel} footer [role=status]`)?.textContent === candidate, panel, candidate);
        await shot(lang, width, `${screen}-selected`);
        await click(`${panel} footer button`, ja ? 'キャンセル' : 'Cancel');
        await wait((panel, opener) => !document.querySelector(panel) && document.activeElement.matches(opener), panel, opener);
        if (screen === 'parent') {
          const confirm = ja ? '移動' : 'Move';
          assert.equal(await run(visibleButton, confirm), false);
          await click(opener);
          await click('[role=menuitem]', ja ? '親を設定' : 'Set parent');
          await wait(selector => !!document.querySelector(selector), `${panel} input`);
          await fill(`${panel} input`, candidate);
          await click(`${panel} button`, candidate);
          await click(`${panel} footer button`, ja ? '選ぶ' : 'Choose');
          await wait(visibleButton, confirm);
          await wait(candidate => [...document.querySelectorAll('h2,h3')].some(heading => heading.textContent.includes(candidate)), candidate);
          await shot(lang, width, 'parent-preview');
        } else {
          assert.equal(await run(() => document.body.dataset.modelChoice), undefined);
          await click(opener);
          await wait(selector => !!document.querySelector(selector), `${panel} input`);
          await click(`${panel} button`, candidate);
          await click(`${panel} footer button`, ja ? '選ぶ' : 'Choose');
          await wait(() => document.body.dataset.modelChoice === 'chosen');
        }
      } else {
        await wait(screen => !!document.querySelector(screen === 'parent' ? '.thread-move-list' : '.model-picker'), screen);
        await shot(lang, width, `${screen}-before`);
      }
    }
  }
} finally { socket.close(); }
