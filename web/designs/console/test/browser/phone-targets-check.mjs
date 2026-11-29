import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const appPort = 19571;
const debugPort = 19572;
const browser = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'studio120-phone-targets-'));
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'designs/console/test/browser/vite.config.mjs', '--host', '127.0.0.1', '--port', String(appPort), '--strictPort'], { stdio: 'ignore' });
const chrome = spawn(browser, ['--headless', '--disable-gpu', '--disable-extensions', '--no-first-run','--use-mock-keychain','--password-store=basic', `--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`, '--remote-allow-origins=*', 'about:blank'], { stdio: 'ignore' });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let ws;
try {
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    try {
      page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(item => item.type === 'page');
      if (!page) await delay(100);
    } catch { await delay(100); }
  }
  assert(page, 'headless Chrome page is available');
  let viteReady = false;
  for (let i = 0; i < 100 && !viteReady; i++) { try { viteReady = (await fetch(`http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html`)).ok; } catch {} if (!viteReady) await delay(100); }
  assert(viteReady, 'Vite fixture server is available');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await once(ws, 'open');
  let sequence = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const resolve = pending.get(message.id);
    if (resolve) { pending.delete(message.id); resolve(message.result); }
  };
  const call = (method, params = {}) => new Promise(resolve => {
    const id = ++sequence;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const until = async (expression, label) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw Error(`Timed out waiting for ${label}: ${JSON.stringify(await evaluate(`({url:location.href,body:document.body.innerText.slice(0,800),error:document.querySelector('vite-error-overlay')?.shadowRoot?.innerText})`))}`);
  };
  const click = async selector => {
    const didClick = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.click();return true})()`);
    assert(didClick, `Found ${selector}`);
  };
  const assertMinHeight = async (selector, label) => {
    const result = await evaluate(`(()=>[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e=>getComputedStyle(e).display!=='none'&&e.getBoundingClientRect().height>0).map(e=>({name:e.getAttribute('aria-label')||e.innerText||e.tagName,height:e.closest('.form-field-root')?.getBoundingClientRect().height||e.getBoundingClientRect().height})))()`);
    assert(result.length, `${label} are rendered`);
    assert(result.every(item => item.height >= 44), `${label} reach 44px: ${JSON.stringify(result)}`);
  };

  await call('Page.enable');
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=footer-lifecycle&panel=all-tabs` });
  await until("!!document.querySelector('.app .tabbar') && !!document.querySelector('.phone-panel-footer button')", 'mounted phone fixture');

  await click('.phone-panel-footer button');
  await until(`!!document.querySelector('dialog[open] [data-tab-placement="sheet"] [role="tab"]')`, 'right-panel sheet tabs');
  const tablist = 'dialog[open] [data-tab-placement="sheet"] [role="tablist"]';
  const assertSheetTargets = async () => {
    const targets = await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(`${tablist} [role="tab"]`)}), tab => {
      const {width, height} = tab.getBoundingClientRect();
      return {name:tab.getAttribute('aria-label'), width, height};
    })`);
    assert.equal(targets.length, 6, 'all sheet tabs are rendered');
    assert(targets.every(tab => tab.width >= 44 && tab.height >= 44), `sheet tabs reach 44 × 44 CSS px: ${JSON.stringify(targets)}`);
  };
  await assertSheetTargets();
  await click(`${tablist} [data-panel-tab="awaiting-reply"]`);
  await call('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
  await until(`document.querySelector(${JSON.stringify(tablist)})?.dataset.labels==='icons' && document.querySelector('dialog[open] .work-sheet-head h2')?.textContent.endsWith('Awaiting reply')`, 'icons-only sheet and active heading');
  const narrowSheet = await evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(tablist)}), rect = row.getBoundingClientRect();
    return {viewport:innerWidth,width:row.clientWidth,scroll:row.scrollWidth,tabs:[...row.querySelectorAll('[role=tab]')].map(tab => {
      const r = tab.getBoundingClientRect();
      return {top:r.top, inside:r.left>=rect.left && r.right<=rect.right, name:tab.getAttribute('aria-label'), labelVisible:!!tab.querySelector('.panel-tab-label').getClientRects().length};
    })};
  })()`);
  assert(narrowSheet.viewport === 320 && narrowSheet.scroll === narrowSheet.width && new Set(narrowSheet.tabs.map(tab => tab.top)).size === 1 && narrowSheet.tabs.every(tab => tab.inside && tab.name && !tab.labelVisible), `sheet icons fit on one line with full accessible names: ${JSON.stringify(narrowSheet)}`);
  await assertSheetTargets();
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await click('dialog[open] .work-sheet-head button');
  await until("!document.querySelector('dialog[open]')", 'sheet close');

  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar#/monitor` });
  await until("!!document.querySelector('.app .tabbar')", 'monitor fallback fixture mounted');
  await delay(500);
  await until("!['Monitor','Threads'].includes(document.querySelector('.crumb b')?.textContent||'')", 'removed Monitor route fallback');
  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar#/threads` });
  await until("!!document.querySelector('.app .tabbar')", 'threads fallback fixture mounted');
  await delay(500);
  await until("!['Monitor','Threads'].includes(document.querySelector('.crumb b')?.textContent||'')", 'removed Threads route fallback');

  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar#/conversation/lead` });
  await until("!!document.querySelector('[data-settings-toggle]')", 'selected conversation');
  const columns = await evaluate("getComputedStyle(document.querySelector('.app .tabbar')).gridTemplateColumns.split(' ').length");
  assert.equal(columns, 3, 'phone navigation has exactly three tabs');
  await click('button[aria-label="Open thread list"]');
  await until("document.querySelector('#thread-sidebar:modal')", 'sidebar drawer');
  await until("!!document.querySelector('#thread-sidebar .children-chip button')", 'child-count chip');
  await evaluate(`document.querySelector('#thread-sidebar .children-chip button').scrollIntoView({ block: 'center' })`);
  await until(`(() => {
    const chip = document.querySelector('#thread-sidebar .children-chip button');
    const r = chip.getBoundingClientRect();
    return chip.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })()`, 'visible child-count chip');
  const chip = await evaluate(`(() => {
    const button = document.querySelector('#thread-sidebar .children-chip button');
    const row = button.closest('[data-sidebar-row]');
    const rect = button.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rowRect.top;
    const hits = Array.from({ length: 44 }, (_, i) => button.contains(document.elementFromPoint(x, y + i)));
    const ownsCenter = selector => {
      const control = row.querySelector(selector);
      const r = control.getBoundingClientRect();
      return control.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    };
    return { viewport: innerWidth, visibleHeight: rect.height, rowHeight: rowRect.height,
      hitPixels: hits.filter(Boolean).length, titleHit: ownsCenter('.tree-link'),
      menuHit: ownsCenter('.list-row-action button'), x, y, route: location.hash };
  })()`);
  assert.equal(chip.viewport, 390);
  assert.equal(chip.visibleHeight, 20, 'child-count chip stays visually compact');
  assert.equal(chip.rowHeight, 44, 'child-count chip does not enlarge the row');
  assert.equal(chip.hitPixels, 44, `child-count chip covers 44 contiguous CSS pixels: ${JSON.stringify(chip)}`);
  assert(chip.titleHit && chip.menuHit, 'the title and menu keep independent hit targets');
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: chip.x, y: chip.y + 3 }] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(`document.querySelector('#thread-sidebar .children-chip button').getAttribute('aria-expanded') === 'true'`, 'child disclosure from outside the visible chip');
  assert.equal(await evaluate('location.hash'), chip.route, 'child disclosure does not navigate');
  await click('#thread-sidebar .children-chip button');
  console.log(JSON.stringify({ childCountChip: chip }));
  const textButton = async text => {
    const found = await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!b)return false;b.click();return true})()`);
    assert(found, `Found button ${text}`);
  };
  await click('.sidehead button[aria-label="Thread list actions"]');
  const selectThreadItems = "[...document.querySelectorAll('[role=menuitem]')].find(n=>n.textContent.trim()==='Select Threads')";
  await until(`!!${selectThreadItems}`, 'Thread list menu lists Select Threads');
  await evaluate(`${selectThreadItems}.click()`);
  const firstCheckbox = await evaluate("(()=>{const e=document.querySelector('#thread-sidebar input[aria-label^=\"Select \"]');if(!e)return false;e.click();return true})()");
  assert(firstCheckbox, 'active Thread row can be selected');
  const selectionButtons = await evaluate("[...document.querySelectorAll('.selbar button')].map(b=>({text:b.textContent.trim(),height:b.getBoundingClientRect().height}))");
  assert(selectionButtons.some(button => button.text === 'Archive'), `selection bar exposes Archive: ${JSON.stringify(selectionButtons)}`);
  assert(selectionButtons.every(button => button.height >= 44), `selection actions reach touch size: ${JSON.stringify(selectionButtons)}`);
  const closeSelection = await evaluate("(()=>{const b=[...document.querySelectorAll('.selbar button')].find(e=>e.textContent.trim()==='Close');if(!b)return false;b.click();return true})()");
  assert(closeSelection, 'close selection mode');
  const rowMenu = '#thread-sidebar .thread-item-root .list-row-action button';
  await click(rowMenu);
  await textButton('Edit tags…');
  await until("document.querySelector('.alerts')?.innerText.includes('Tags for this Thread')", 'single-Thread tag editor');
  await assertMinHeight('.alerts button', 'tag editor actions');
  await textButton('Close');
  await click('button[aria-label="Open thread list"]');
  await until("document.querySelector('#thread-sidebar:modal')", 'sidebar reopened after tag editor');
  await click(rowMenu);
  await textButton('Set parent');
  await until("document.querySelector('.alerts')?.innerText.includes('New parent')", 'single-Thread Move picker');
  await assertMinHeight('.thread-move-list button', 'Move picker choices');
  await evaluate("document.querySelector('.thread-move-list')?.scrollTo(0,document.querySelector('.thread-move-list').scrollHeight)");
  const moveBounds = await evaluate("(()=>{const e=document.querySelector('.thread-move-list');return {height:e?.clientHeight,scroll:e?.scrollHeight}})()");
  assert(moveBounds.height && moveBounds.scroll >= moveBounds.height, `Move list has a bounded scroll viewport: ${JSON.stringify(moveBounds)}`);
  await textButton('Close');

  await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar#/conversation/secretary` });
  const menuPoint = `(() => {
    const row = [...document.querySelectorAll('#thread-sidebar [data-sidebar-row]')].find(row =>
      row.querySelector('a')?.textContent.includes('Leader') && row.getClientRects().length);
    const button = row?.querySelector('button[aria-haspopup="menu"]');
    if (!button || getComputedStyle(button).visibility !== 'visible') return null;
    const r = button.getBoundingClientRect();
    if (r.width < 44 || r.height < 44) return null;
    const inside = (x,y) => document.elementFromPoint(x,y)?.closest('button') === button;
    const cx = (r.left + r.right)/2, cy = (r.top + r.bottom)/2;
    const edges = [[r.left+1,cy],[r.right-1,cy],[cx,r.top+1],[cx,r.bottom-1]];
    return edges.every(([x,y]) => inside(x,y)) ? {x:r.right-4,y:cy} : null;
  })()`;
  await until(`document.body.innerText.includes('Secretary')`, 'wide sidebar');
  await until(`matchMedia('(any-pointer:coarse)').matches && !!${menuPoint}`, 'wide coarse-pointer unselected Thread menu has an unobstructed 44 px target');
  const corner = await evaluate(menuPoint);
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [corner] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(`Array.from(document.querySelectorAll('[role="menuitem"]')).some(item => item.getClientRects().length) && location.hash === '#/conversation/secretary'`, 'tapping near the trailing edge opens the unselected Thread menu without navigating');
  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?shot=app#/apps/board` });
  const framePoint = `(() => {
    const frame = [...document.querySelectorAll('iframe')].find(frame => frame.title.startsWith('Long app title') && frame.getClientRects().length);
    if (!frame) return null;
    const {left, top} = frame.getBoundingClientRect();
    return {x:Math.ceil(left)+4,y:Math.ceil(top)+10};
  })()`;
  await until(`document.title === 'Ready inside app' && !!${framePoint}`, 'open Apps page');
  await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  const edge = await evaluate(framePoint);
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [edge] });
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(`document.title === 'Tapped inside app'`, 'tap at the Apps frame leading edge reaches its button');
  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar#/conversation/secretary` });
  const visible = selector => `!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`;
  const width = value => evaluate(`document.querySelector('.app').style.width = '${value}px'`);
  await until(`document.body.innerText.includes('Secretary')`, 'conversation remounted');
  await width(899.5);
  await until(visible('button[aria-label="Open thread list"]'), 'drawer opener below 900 px, including fractional widths');
  await click('button[aria-label="Open thread list"]');
  await until(`!!document.querySelector('#thread-sidebar:modal')`, 'drawer opens at fractional width');
  await width(1000);
  await until(`!document.querySelector('#thread-sidebar:modal') && ${visible('.phone-panel-footer button')} && !${visible('.details')}`, 'docked sidebar and right panel opener at 1000 px');
  await width(1180);
  await until(`!${visible('.phone-panel-footer button')} && ${visible('.details')}`, 'docked right panel at 1180 px');
  console.log('Wide coarse pointer: tap reaches the Apps frame leading edge');
  console.log('Wide coarse pointer: unselected Thread menu opens near the edge of its 44 px target');
  console.log(JSON.stringify({ viewport: 390, panelTabs: '>=44x44px', narrowSheet: { viewport: narrowSheet.viewport, row: narrowSheet.width, tabs: narrowSheet.tabs.length }, selectionActions: '>=44px', tagActions: '>=44px', moveChoices: '>=44px' }));
} finally {
  ws?.close();
  for (const child of [chrome, vite]) if (child.exitCode === null) {
    const done = once(child, 'exit'); child.kill('SIGTERM'); await done.catch(() => {});
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
