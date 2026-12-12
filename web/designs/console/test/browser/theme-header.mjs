// Manual only. Use a fresh loopback Studio/Core pair and a disposable Chrome profile.
// See theme-header.md for the fixture and invocation. No page styles are injected.
import assert from 'node:assert/strict';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';

const [chromeBin, profile, address] = process.argv.slice(2);
const url = new URL(address);
assert.equal(url.hostname, '127.0.0.1');
const chrome = launchChrome(chromeBin, profile, () => {}, AbortSignal.timeout(30_000));
try {
  const { sessionId } = await chrome.attachStartupPage();
  const call = (method, params) => chrome.call(method, params, sessionId);
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const width = (width) => call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await call('Page.enable');
  await width(1100);
  const loaded = await call('Page.navigate', { url: new URL('/#/settings/appearance', url).href });
  assert(!loaded.errorText, loaded.errorText);
  await call('Page.createIsolatedWorld', { frameId: loaded.frameId, worldName: 'theme-header' });
  await evaluate(`globalThis.waitFor = predicate => new Promise(resolve => {
    const observe = new MutationObserver(check);
    function check() { const value = predicate(); if (value) { observe.disconnect(); resolve(value); } }
    observe.observe(document, { childList: true, subtree: true, attributes: true });
    check();
  }); globalThis.button = text => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text); true`);
  await evaluate(`waitFor(() => button('header-fit')).then(() => true)`);
  const measure = () => evaluate(`(() => {
    const header = document.querySelector('.main > .top');
    const control = header.querySelector('[data-settings-toggle]');
    const brand = document.querySelector('.side .brand');
    const rect = header.getBoundingClientRect(), target = control.getBoundingClientRect();
    const style = getComputedStyle(header);
    return { height: rect.height, brand: brand.getBoundingClientRect().height, target: target.height,
      fits: target.top >= rect.top + parseFloat(style.paddingTop) &&
        target.bottom <= rect.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth) };
  })()`);
  const desktop = await measure();
  assert.equal(desktop.height, 48);
  assert.equal(desktop.brand, desktop.height);
  await width(400);
  const phone = await measure();
  assert.equal(phone.height, 48);
  await evaluate(`button('header-fit').click(); waitFor(() => button('Use theme')).then(button => { button.click(); return true; })`);
  await evaluate(`waitFor(() => !button('Use theme') && button('header-fit')?.getAttribute('aria-pressed') === 'true')`);
  const customPhone = await measure();
  assert.equal(customPhone.target, 55);
  assert(customPhone.fits && customPhone.height >= 86, JSON.stringify(customPhone));
  await width(1100);
  const customDesktop = await measure();
  assert.equal(customDesktop.brand, customDesktop.height);
  console.log(JSON.stringify({ desktop, phone, customDesktop, customPhone }));
} finally {
  await chrome.close();
}
