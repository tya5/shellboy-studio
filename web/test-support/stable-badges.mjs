import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview } from 'vite';
import { launchChrome } from '../../tools/chrome-pipe.mjs';
import { removeBrowserScratch } from './remove-browser-scratch.mjs';

const work = await mkdtemp(join(tmpdir(), 'studio-stable-badges-'));
const candidates = process.env.CHROME_BIN ? [process.env.CHROME_BIN] : process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
  : process.platform === 'win32'
    ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map(path => join(path, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
let chrome;
for (const candidate of candidates) {
  try { await access(candidate); chrome = candidate; break; } catch { /* Try the next installed browser. */ }
}
assert(chrome, 'Chrome is required for real badge geometry; set CHROME_BIN to its executable');
const out = process.env.BADGE_CAPTURES ? resolve(process.env.BADGE_CAPTURES) : undefined;
const captureOnly = process.argv.includes('--capture-only');
assert(!captureOnly || out, '--capture-only requires BADGE_CAPTURES');
let server, browser;
try {
  const fixture = { outDir: join(work, 'dist'), rolldownOptions: { input: 'test-support/stable-badges.html' } };
  await build({ configFile: false, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, build: fixture, logLevel: 'error' });
  server = await preview({ configFile: false, build: fixture, preview: { host: '127.0.0.1', port: 0 } });
  let onLoad;
  // The fine views stand for a mouse, the coarse ones for touch (their emulation answers hover:none, pointer:coarse). A runner
  // without a pointing device (headless Linux CI) otherwise answers hover:none and the row action never shows on hover.
  // Blink's enums: hover none=1, hover=2; pointer none=1, coarse=2, fine=4.
  const mouse = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';
  browser = launchChrome(chrome, join(work, 'profile'), event => { if (event.method === 'Page.loadEventFired') onLoad?.(); }, AbortSignal.timeout(90000), undefined, [mouse]);
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params) => browser.call(method, params, sessionId);
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  await call('Page.enable');
  if (out) await mkdir(out, { recursive: true });
  const modes = new Set();
  for (const [name, vw, vh, theme, placement] of [['desktop-light', 1440, 900, 'light', 'dock'], ['desktop-dark', 1440, 900, 'dark', 'dock'], ['desktop-coarse', 1440, 900, 'light', 'dock'], ['phone-fine', 390, 844, 'light', 'sheet'], ['phone-light', 390, 844, 'light', 'sheet'], ['phone-dark', 390, 844, 'dark', 'sheet']]) {
    const coarse = name === 'phone-light' || name === 'phone-dark' || name === 'desktop-coarse';
    await call('Emulation.setTouchEmulationEnabled', { enabled: coarse });
    await call('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 2, mobile: vw < 500 });
    const loaded = Promise.withResolvers();
    onLoad = loaded.resolve;
    const watchdog = setTimeout(() => loaded.reject(Error('Fixture did not load')), 8000);
    try {
      await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}test-support/stable-badges.html?theme=${theme}&view=${name}` });
      await loaded.promise;
    } finally { clearTimeout(watchdog); onLoad = undefined; }
    const move = (x, y) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const press = async (x, y) => {
      if (coarse) {
        await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
      }
    };
    const close = async () => {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    };
    if (!captureOnly) {
      const device = await evaluate(`Object.fromEntries(['hover:hover','any-hover:hover','pointer:fine','pointer:coarse','any-pointer:fine','any-pointer:coarse'].map(query => [query, matchMedia('(' + query + ')').matches]))`);
      const expected = coarse
        ? { 'hover:hover': false, 'any-hover:hover': false, 'pointer:fine': false, 'pointer:coarse': true, 'any-pointer:fine': false, 'any-pointer:coarse': true }
        : { 'hover:hover': true, 'any-hover:hover': true, 'pointer:fine': true, 'pointer:coarse': false, 'any-pointer:fine': true, 'any-pointer:coarse': false };
      assert.deepEqual(device, expected, `${name}: this view stands for ${coarse ? 'touch' : 'a mouse'}, but Chrome answers the pointer media queries differently`);
      for (const width of [260, 320]) {
        const band = await evaluate(`populatedBandLayout(${width})`);
        assert(band.countShown && band.refreshEnabled, `${name} ${width}: exercise a populated band with Refresh`);
      }
      const deep = await evaluate('cappedTree()');
      assert.equal(deep.shallowGuide, deep.shallowDisclosure, `${name}: a guide within the uncapped depth must center under its parent's disclosure`);
      // Past the cap the children keep the parent's own track, so the guide stays at the last uncapped column, one column left of it.
      assert.equal(deep.guide, deep.disclosure - deep.column, `${name}: a capped parent's guide must stay one column left of its own disclosure`);
      assert.equal(deep.guide, deep.shallowGuide, `${name}: a capped parent's guide must stay at the last uncapped column`);
      assert.equal(deep.childLane, deep.loadingInset, `${name}: placeholder must match capped child inset`);
      assert.equal(deep.continuedOffset, deep.laneOffset, `${name}: continuation must use the capped depth offset`);
      assert.equal(deep.level, '6');
    }
    const tone = {};
    const layout = () => evaluate('sidebarRowLayout()');
    const metadataByDepth = new Map();
    for (const depth of [0, 1, 2, 3]) for (let mask = 0; mask < 16; mask++) {
      await move(vw - 1, vh - 1);
      await evaluate(`sidebarRow(false,${mask},"Studio delivery",${depth})`);
      await evaluate("new Promise(resolve => requestAnimationFrame(resolve))");
      const idle = await layout();
      await move(idle.row[0] + 1, idle.row[1] + 1);
      const hover = await layout();
      await evaluate(`sidebarRow(true,${mask},"Studio delivery",${depth})`);
      await move(vw - 1, vh - 1);
      const selected = await layout();
      const capture = out && ((depth === 0 && [0, 1].includes(mask)) || (depth === 3 && mask === 15));
      const rowShot = async state => {
        if (!capture) return;
        const clip = { x: 0, y: 0, width: selected.row[2], height: selected.row[3] * 3, scale: 1 };
        const shot = await call('Page.captureScreenshot', { format: 'png', clip });
        await writeFile(join(out, `${name}-row-menu-${mask === 15 ? 'nested-all' : mask === 1 ? 'child-only' : 'absent'}-${state}.png`), Buffer.from(shot.data, 'base64'));
      };
      await rowShot('selected');
      const [actionX, actionY, actionW, actionH] = selected.action;
      await press(actionX + 1, actionY + actionH / 2);
      const opened = await layout();
      if (!captureOnly) {
        assert(!idle.hovered && idle.visible === (placement === 'sheet' || coarse) && (coarse || hover.hovered) && hover.visible && selected.visible && opened.open, `${name}: exercise actual row states ${mask} ${JSON.stringify({idle,hover,selected,opened})}`);
        if (depth === 0 && [1, 5, 9, 13].includes(mask)) tone[mask] = idle.urgencyColor;
        if (depth === 0 && mask === 13) {
          assert.notEqual(tone[1], tone[5], `${name}: running differs from neutral`);
          assert.notEqual(tone[5], tone[9], `${name}: waiting differs from running`);
          assert.equal(tone[13], tone[9], `${name}: waiting wins when both waiting and running are present`);
        }
        assert.equal(idle.title[0], idle.disclosure[0] + idle.disclosure[2], `${name}: title follows disclosure lane`);
        if (depth > 0 && metadataByDepth.has(depth - 1)) assert.equal(idle.disclosure[0], metadataByDepth.get(depth - 1).title[0]);
        if (!metadataByDepth.has(depth)) metadataByDepth.set(depth, idle);
        const base = metadataByDepth.get(0);
        for (const k of ['pendingBox', 'status', 'age', 'action']) assert.deepEqual(idle[k], base[k], `${name}: ${k} moved with depth or facts`);
        for (const [state, sample] of Object.entries({idle, hover, selected, opened})) {
          const context = `${name} depth=${depth} facts=${mask} ${state}`;
          assert.equal(sample.row[2], placement === 'dock' ? 260 : 390, context);
          assert.equal(sample.coarse, coarse, `${context}: actual pointer mode`);
          if (!sample.open) {
            assert(sample.edges.every(hit => hit === sample.visible), `${context}: hit rectangle does not match its painted box ${JSON.stringify(sample)}`);
            assert(!sample.outside.some(Boolean), `${context}: menu steals pointer hits outside its rail`);
          }
          if (coarse) assert(sample.action[2] >= 44 && sample.action[3] >= 44, `${context}: touch target is smaller than 44 CSS px`);
          assert(sample.title[2] > 0, `${context}: title has no width`);
          assert(sample.ellipsis, `${context}: truncate only within the title slot`);
          if (sample.needed <= sample.title[2]) assert(sample.fits, `${context}: title clips despite available space`);
          assert.deepEqual(sample.slots, idle.slots, `${context}: menu state moved one or more slots`);
          for (let i = 0; i < sample.slots.length; i++) {
            const [left, top, width, height] = sample.slots[i];
            const [rowX, rowY, rowW, rowH] = sample.row;
            assert(left >= rowX && left + width <= rowX + rowW && top >= rowY && top + height <= rowY + rowH, `${context}: a slot extends outside the row`);
            if (i > 0) {
              const [prevLeft, , prevWidth] = sample.slots[i - 1];
              assert(prevLeft + prevWidth <= left + 0.05, `${context}: adjacent slots overlap ${JSON.stringify(sample)}`);
            }
          }
          if (sample.badgeBox) {
            const [x, , width] = sample.badgeBox;
            const [left, , lane] = sample.pendingBox;
            assert(x >= left && x + width <= left + lane, `${context}: badge spills out of its own slot`);
            assert(sample.counts.some(count => count.text === '9+' && count.fits), `${context}: the pending badge must show its entire 9+`);
          }
          assert(sample.ageFits, `${context}: inline age must fit ${JSON.stringify(sample)}`);
          assert.deepEqual(sample.age, idle.age, `${context}: menu state changed the age lane`);
          assert(sample.counts.every(count => count.fits && count.text.length <= 3), `${context}: compact counts must fit ${JSON.stringify(sample)}`);
        }
      }
      await rowShot('open');
      await close();
      if (!captureOnly && depth === 3 && mask === 15) {
        assert(!(await layout()).open, `${name}: Escape closes the menu`);
        // Chrome retargets coarse taps near controls; use the age center for
        // the real tap and the exact slot edges for the hit-test probes above.
        await press(coarse ? selected.age[0] + selected.age[2] / 2 : actionX - 1, actionY + actionH / 2);
        assert(!(await layout()).open, `${name}: the edge of the age slot must not open the menu`);
        if (!coarse) {
          await press(actionX + actionW + 1, actionY + actionH / 2);
          assert(!(await layout()).open, `${name}: the point after the action must not open the menu`);
        }
        await press(actionX + actionW - 1, actionY + actionH / 2);
        assert((await layout()).open, `${name}: the opposite edge of the rail must open the menu`);
        await close();
      }
    }
    const variant = (value, width, expected) => evaluate(`badgeVariant(${JSON.stringify(value) ?? 'undefined'},${width},${JSON.stringify(placement)},"work",${JSON.stringify(expected) ?? 'undefined'})`);
    const runs = await evaluate(`badgeModes(${JSON.stringify(placement)})`);
    assert.deepEqual(runs.map(run => run.mode), ['all', 'active', 'icons'], `${name}: walking the width down must show each tab mode once, widest first ${JSON.stringify(runs)}`);
    const widths = Object.fromEntries(runs.map(run => [run.mode, Math.round((run.widest + run.narrowest) / 2)]));
    if (!captureOnly) {
      const retained = await evaluate('otherSlots(`${enrolledRetention}+`)');
      assert(retained.band.count.fits && retained.band.count.text.trimEnd().endsWith('+'),
        `${name}: the rendered band count at enrolled retention must show its lower-bound marker`);
      for (const [mode, width] of Object.entries(widths)) {
        const absent = await variant(undefined, width, mode);
        modes.add(absent.mode);
        for (const [source, expected] of [[1, '1'], ['2+', '2+'], [99, '9+'], ['999+', '9+']]) {
          const state = await variant(source, width, mode);
          assert.deepEqual(state.immediate.boxes, absent.boxes, `${name} ${width} ${source} moved tab or sibling boxes at publication`);
          assert.deepEqual(state.boxes, absent.boxes, `${name} ${width} ${source} moved tab or sibling boxes`);
          for (const { count, textLayout, badge, icon, tab, labelShown } of state.badges) {
            assert.equal(count, expected);
            assert(textLayout.fits && !textLayout.ellipsis, `${name} tab ${source} clips count text`);
            if (source === 1) assert.equal(badge[2], badge[3]);
            if (labelShown) {
              assert.equal(badge[0] + badge[2], tab[0] + tab[2]);
              assert(badge[1] < icon[1]);
            } else {
              assert(badge[0] < icon[0] + icon[2] && badge[1] < icon[1]);
            }
          }
          if (mode === 'active') {
            assert.deepEqual(state.badges.map(badge => badge.labelShown), [false, true]);
            assert.equal(state.badges[0].badge[1], state.badges[1].badge[1]);
          }
        }
      }
      for (const locale of ["en", "ja"]) {
        const baseline = await evaluate(`otherSlots(undefined,false,${JSON.stringify(locale)})`);
        if (placement === 'sheet') assert(baseline.titleRoom > 0, `${name}: the Thread title must show at least its first word with no counts`);
        if (placement === 'dock') assert.equal(baseline.band.width, 260);
        if (locale === 'en') assert.equal(baseline.band.label, 'This Studio');
        assert(baseline.band.labelFits, `${name} ${locale}: uncounted sidebar group label must fit`);
        assert.deepEqual(baseline.badges, { nav: null, thread: null, filter: null });
        for (const [value, longStatus, badgeText] of [[1, false, '1'], ['2+', false, '2+'], [99, false, '9+'], ['999+', false, '9+'], ['999+', true, '9+'], [`${Number.MAX_SAFE_INTEGER}+`, true, '9+']]) {
          const state = await evaluate(`otherSlots(${JSON.stringify(value)},${longStatus},${JSON.stringify(locale)})`);
          const largest = value === `${Number.MAX_SAFE_INTEGER}+`;
          for (const [component, expected] of Object.entries(baseline.boxes)) {
            assert.deepEqual(state.boxes[component], expected, `${name} ${component} ${value} (${longStatus}) moved sibling boxes`);
          }
          for (const [component, count] of Object.entries(state.badges)) {
            assert.equal(count?.text, component === 'filter' && value === '2+' ? '2' : badgeText, `${name} ${component} ${value}`);
            assert(count.fits && !count.ellipsis, `${name} ${component} ${value} clips badge text`);
          }
          if (placement === 'sheet') assert(state.titleRoom > 0, `${name}: counts must leave room for the Thread title`);
          assert(state.counts.length > 0);
          for (const count of state.counts) assert(count.fits && !count.ellipsis, `${name} ${locale} ${count.text} clips count text`);
          if (largest) {
            const full = `${Number.MAX_SAFE_INTEGER.toLocaleString(locale)}+`;
            assert(state.band.caption?.includes(full));
            assert(state.foldName?.includes(full.slice(0, -1)) && state.foldName.includes(locale === 'ja' ? '以上' : 'or more'), `${name} ${locale} fold label lacks the full lower-bound fact`);
            assert.equal(state.threadCounts.length, 0, `${name} ${locale}: child counts belong in the disclosure label, not inline`);
            const localized = locale === 'ja' ? '9007.1兆+' : '9007.1T+';
            assert(state.counts.some(count => count.full === full && count.text === localized), `${name} ${locale} did not show the compact maximum and full fact`);
          }
        }
      }
    }
    if (out) {
      for (const [tag, value] of [['absent', undefined], ['one', 1], ['many', 12]]) {
        const mode = vw < 500 ? 'active' : 'all';
        await variant(value, widths[mode], captureOnly ? undefined : mode);
        const screenshot = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(out, `${name}-${tag}.png`), Buffer.from(screenshot.data, 'base64'));
      }
      for (const [tag, variant] of [['absent', 'otherSlots()'], ['capped', 'otherSlots("9007199254740991+")']]) {
        await evaluate(variant);
        await evaluate(`document.querySelector('[data-case="band"]').scrollIntoView({block:"center"})`);
        const screenshot = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(out, `${name}-sidebar-band-${tag}.png`), Buffer.from(screenshot.data, 'base64'));
      }
    }
    let storageBaseline;
    for (const [tag, large, locale] of [['absent', false, 'en'], ['long', true, 'en'], ['long-ja', true, 'ja']]) {
      const state = await evaluate(`sectionCounts(${large},${JSON.stringify(locale)})`);
      if (!captureOnly) {
        if (placement === 'sheet') {
          assert(state.storageRows.length && state.storageRows.every(row => row.fits), `${name} ${tag}: a Storage title or fact clipped despite sufficient space`);
          const boxes = state.storageRows.map(row => row.boxes);
          if (!large) storageBaseline = boxes;
          else if (locale === 'en') assert.deepEqual(boxes, storageBaseline, `${name}: Storage slots moved when facts arrived`);
        }
        if (!large) {
          assert.equal(state.storageFull, undefined);
          assert.equal(state.capped, undefined);
          assert(state.paged && !/\d/.test(state.paged), `${name}: unknown continuation must not invent a count`);
        } else {
          const compact = locale === 'ja' ? '1.2万' : '12.3K';
          assert(state.storage.includes(compact) && state.size === '256 B');
          assert.equal(state.storageFull, '12,345');
          assert(state.paged && !/\d/.test(state.paged));
          assert(state.capped.includes(compact) && !state.capped.includes('+'));
          const { nodes } = await call('Accessibility.getFullAXTree', {});
          const names = nodes.filter(node => node.role?.value === 'button').map(node => node.name?.value?.replace(/\s/g, ''));
          assert(names.includes(locale === 'ja' ? '残り12,345件を表示' : 'Show12,345more'), `${name} ${locale}: drill-in button must speak the full count`);
        }
      }
      if (out) {
        const screenshot = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(out, `${name}-section-counts-${tag}.png`), Buffer.from(screenshot.data, 'base64'));
      }
    }
  }
  if (!captureOnly) {
    assert.deepEqual([...modes].sort(), ['active', 'all', 'icons']);
    console.log('Stable badge DOM invariant: tabs and shared count/status sibling boxes identical across all variants.');
  }
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
  await removeBrowserScratch(work);
}
