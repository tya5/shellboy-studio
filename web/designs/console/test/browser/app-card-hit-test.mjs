import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const server = await createServer({
  configFile: false,
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  optimizeDeps: { noDiscovery: true, include: ['preact', 'preact/hooks', 'preact/jsx-dev-runtime', '@preact/signals', '@preact/signals-core', 'markdown-it', 'qrcode-generator'] },
  root,
  server: { host: '127.0.0.1', port: 0 },
});
await server.listen();
const appPort = server.httpServer.address().port;
const browserBin = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = await mkdtemp(join(tmpdir(), 'studio-app-card-'));
let sessionId;
let pageLoad;
const browser = launchChrome(browserBin, profile, response => {
  if (response.sessionId === sessionId && response.method === 'Page.loadEventFired') pageLoad?.();
});
try {
  ({ sessionId } = await browser.attachStartupPage());
  const command = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async expression => {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression, message) => {
    const ready = await evaluate(`new Promise((resolve, reject) => {
      const finish = value => { observer.disconnect(); clearTimeout(timeout); removeEventListener('hashchange', test); resolve(value); };
      const test = () => { try { if (${expression}) finish(true); } catch (error) { observer.disconnect(); clearTimeout(timeout); removeEventListener('hashchange', test); reject(error); } };
      const observer = new MutationObserver(test); observer.observe(document, {subtree:true, childList:true, attributes:true});
      const timeout = setTimeout(() => { observer.disconnect(); removeEventListener('hashchange', test); reject(new Error(${JSON.stringify(message)})); }, 15000);
      addEventListener('hashchange', test); test();
    })`);
    assert(ready, message);
  };
  const navigate = async url => {
    let loaded;
    const signal = new Promise(resolve => { loaded = resolve; });
    pageLoad = loaded;
    await command('Page.navigate', { url });
    await Promise.race([signal, new Promise((_, reject) => setTimeout(() => reject(new Error('Navigation load event timed out')), 4500))]);
    pageLoad = undefined;
  };
  const click = async ({ x, y }) => {
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  await command('Runtime.enable');
  await command('Page.enable');

  for (const width of [1280, 390]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 390 });
    if (width === 1280) {
      await navigate(`http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?theme=console&shot=app#/apps`);
    } else {
      await evaluate("location.hash='#/apps'; true");
    }
    await waitFor("!!document.querySelector('.app-card .app-card-title')", `AppCard fixture loads at ${width}px`);

    const surface = await evaluate(`(() => {
      const card=document.querySelector('.app-card'), title=card?.querySelector('a.app-card-title');
      const names=card?.querySelector('.app-names'), links=[...(card?.querySelectorAll('a')??[])];
      const free=(box, excluded) => {
        const r=box.getBoundingClientRect();
        for(let yi=1;yi<20;yi++) for(let xi=1;xi<20;xi++) {
          const x=r.left+r.width*xi/20, y=r.top+r.height*yi/20;
          if(excluded.some(e=>{const b=e.getBoundingClientRect();return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom})) continue;
          return {x,y};
        }
        return null;
      };
      return { href:title?.getAttribute('href'), card:card&&free(card,links), row:names&&free(names,[...names.querySelectorAll('a')]) };
    })()`);
    assert.equal(surface.href, '#/apps/board', `primary app title link at ${width}px`);
    assert(surface.card, `blank card space hits the primary native link at ${width}px`);
    assert(surface.row, `blank instance-row space hits the primary native link at ${width}px`);
    await click(surface.card);
    await waitFor("location.hash==='#/apps/board'", `blank card activation opens app at ${width}px`);
    await evaluate("location.hash='#/apps'; true");
    await waitFor("!!document.querySelector('.app-card .app-names a')", `AppCard list returns at ${width}px`);
    const blankRow = await evaluate(`(() => {const row=document.querySelector('.app-card .app-names'),links=[...row.querySelectorAll('a')],r=row.getBoundingClientRect();for(let yi=1;yi<20;yi++)for(let xi=1;xi<20;xi++){const x=r.left+r.width*xi/20,y=r.top+r.height*yi/20;if(links.some(a=>{const b=a.getBoundingClientRect();return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom}))continue;return {x,y}}return null})()`);
    assert(blankRow, `blank instance-row point is available from current library layout at ${width}px`);
    await click(blankRow);
    await waitFor("location.hash==='#/apps/board'", `blank instance-row activation opens app at ${width}px`);
    await evaluate("location.hash='#/apps'; true");
    await waitFor("!!document.querySelector('.app-card .app-names a')", `AppCard list returns before instance hit at ${width}px`);

    const instance = await evaluate(`(() => {const a=document.querySelector('.app-card .app-names a');if(!a)return null;const r=a.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,href:a.getAttribute('href'),hit:document.elementFromPoint(x,y)?.closest('a')?.getAttribute('href')}})()`);
    assert(instance && instance.hit === instance.href, `instance anchor receives its own hit at ${width}px`);
    await click(instance);
    await waitFor(`location.hash==='${instance.href}'`, `independent instance activation opens its destination at ${width}px`);
    console.log(JSON.stringify({ width, primaryHref: surface.href, blankCard: true, blankInstanceRow: true, instanceHref: instance.href }));
  }

  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
  await navigate(`http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?theme=console&view=analytics-period-review#/analytics/overview`);
  await waitFor("[...document.querySelectorAll('.console-disclosure summary')].some(s => s.textContent.trim() === window.fixtureTranslate('weights.adjust'))", 'localized Adjust weights disclosure loads at phone width');
  const trigger = await evaluate(`(() => {const name=window.fixtureTranslate('weights.adjust'),s=[...document.querySelectorAll('.console-disclosure summary')].find(s=>s.textContent.trim()===name),r=s.getBoundingClientRect(),token=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--size-touch'));return {name,height:r.height,min:getComputedStyle(s).minBlockSize,token,hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===s}})()`);
  assert(trigger.height >= trigger.token && trigger.hit, `localized Adjust weights summary meets size-touch and receives its hit: ${JSON.stringify(trigger)}`);
  console.log(JSON.stringify({ phoneDisclosure: trigger }));
} finally {
  const closed = await browser.close();
  await rm(profile, { recursive: true, force: true });
  await server.close();
  if (closed.outcome !== 0) throw new Error(`Chrome shutdown failed: ${JSON.stringify(closed)}`);
}
