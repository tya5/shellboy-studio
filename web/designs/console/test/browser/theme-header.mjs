// Manual only. Use a fresh loopback Studio/Core pair and a disposable Chrome profile.
// See theme-header.md for the fixture and invocation. No page styles are injected.
import assert from 'node:assert/strict';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';

const [chromeBin, profile, address] = process.argv.slice(2);
const url = new URL(address);
assert.equal(url.hostname, '127.0.0.1');
const watchdog = AbortSignal.timeout(30_000);
const world = 'theme-header-committed';
const loads = new Map();
let sessionId, context, wake, failure;
const chrome = launchChrome(chromeBin, profile, event => {
  if (!sessionId || event.sessionId !== sessionId) return;
  const { method, params } = event;
  if (method === 'Page.lifecycleEvent' && params.name === 'load') loads.set(params.loaderId, params.frameId);
  if (method === 'Runtime.executionContextCreated' && params.context.name === world) context = params.context;
  if (context && (method === 'Runtime.executionContextsCleared' ||
      method === 'Runtime.executionContextDestroyed' && params.executionContextUniqueId === context.uniqueId)) {
    failure = new Error('Theme witness document context was retired');
  }
  wake?.();
}, watchdog, error => { failure = error; wake?.(); });
async function eventValue(read) {
  return new Promise((resolve, reject) => {
    function check() {
      const value = read();
      if (!value && !failure && !watchdog.aborted) return;
      wake = undefined;
      watchdog.removeEventListener('abort', check);
      if (failure || watchdog.aborted) reject(failure ?? watchdog.reason);
      else resolve(value);
    }
    wake = check;
    watchdog.addEventListener('abort', check, { once: true });
    check();
  });
}
try {
  ({ sessionId } = await chrome.attachStartupPage());
  const call = (method, params) => chrome.call(method, params, sessionId);
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, uniqueContextId: context.uniqueId, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const width = (width) => call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Page.setLifecycleEventsEnabled', { enabled: true });
  await width(1100);
  const loaded = await call('Page.navigate', { url: new URL('/#/settings/appearance', url).href });
  assert(!loaded.errorText, loaded.errorText);
  assert(loaded.loaderId, 'Appearance must navigate to a new document');
  await eventValue(() => loads.get(loaded.loaderId) === loaded.frameId);
  const { executionContextId } = await call('Page.createIsolatedWorld', { frameId: loaded.frameId, worldName: world });
  await eventValue(() => context?.id === executionContextId && context.auxData?.frameId === loaded.frameId && context.uniqueId);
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
    const row = document.querySelector('.subview .secnav-toolbar');
    const rowRect = row?.getBoundingClientRect();
    const rowTarget = row?.querySelector('button')?.getBoundingClientRect();
    return { height: rect.height, brand: brand.getBoundingClientRect().height, target: target.height,
      row: rowRect && rowRect.height, rowFits: rowTarget && rowTarget.top >= rowRect.top && rowTarget.bottom <= rowRect.bottom,
      fits: target.top >= rect.top && target.bottom <= rect.bottom - parseFloat(style.borderBottomWidth) };
  })()`);
  const desktop = await measure();
  assert.equal(desktop.height, 48);
  assert.equal(desktop.brand, desktop.height);
  await width(400);
  const phone = await measure();
  assert.equal(phone.height, 48);
  assert.equal(phone.row, 48);
  await evaluate(`button('header-fit').click(); true`);
  await evaluate(`waitFor(() => button('header-fit')?.getAttribute('aria-pressed') === 'true')`);
  const customPhone = await measure();
  assert.equal(customPhone.target, 55);
  assert(customPhone.fits && customPhone.height === 56, JSON.stringify(customPhone));
  assert(customPhone.row === customPhone.height && customPhone.rowFits, JSON.stringify(customPhone));
  await width(1100);
  const customDesktop = await measure();
  assert.equal(customDesktop.brand, customDesktop.height);
  console.log(JSON.stringify({ desktop, phone, customDesktop, customPhone }));
} finally {
  await chrome.close();
}
