import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const port = Number(process.env.DEBUG_PORT ?? 19602);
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
const browser = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome = spawn(browser, ['--headless', '--disable-gpu', '--disable-extensions', '--no-first-run', '--use-mock-keychain', '--password-store=basic', '--user-data-dir=' + join(tmpdir(), `studio-app-card-${process.pid}`), '--remote-debugging-port=' + port, '--remote-allow-origins=*', 'about:blank'], { stdio: 'ignore' });
let ws;
try {
  let targets;
  for (let n = 0; n < 100; n++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  assert(targets, 'Chrome starts');
  ws = new WebSocket(targets.find(target => target.type === 'page' && target.url === 'about:blank').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return;
    const promise = waiting.get(message.id);
    waiting.delete(message.id);
    message.error ? promise.reject(Error(message.error.message)) : promise.resolve(message.result);
  };
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id;
    waiting.set(next, { resolve, reject });
    ws.send(JSON.stringify({ id: next, method, params }));
  });
  const evaluate = async expression => {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = async (expression, message) => {
    for (let n = 0; n < 100; n++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(message);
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
    await command('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?theme=console&shot=app#/apps` });
    await waitFor("!!document.querySelector('.app-card .app-card-title')", `AppCard fixture loads at ${width}px`);

    const blank = await evaluate(`(() => {
      const card=document.querySelector('.app-card'), title=card?.querySelector('a.app-card-title');
      const names=card?.querySelector('.app-names'), links=[...(card?.querySelectorAll('a')??[])];
      const free=(box, excluded, wanted) => {
        const r=box.getBoundingClientRect();
        for(let yi=1;yi<20;yi++) for(let xi=1;xi<20;xi++) {
          const x=r.left+r.width*xi/20, y=r.top+r.height*yi/20;
          if(excluded.some(e=>{const b=e.getBoundingClientRect();return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom})) continue;
          if(document.elementFromPoint(x,y)?.closest('a')===wanted) return {x,y};
        }
        return null;
      };
      return {
        titleHref:title?.getAttribute('href'),
        cardPoint:card&&title&&free(card,links,title),
        rowPoint:names&&title&&free(names,[...names.querySelectorAll('a')],title),
        instanceHref:names?.querySelector('a')?.getAttribute('href'),
        instancePoint:(()=>{const a=names?.querySelector('a');if(!a)return null;const r=a.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return {x,y,hit:document.elementFromPoint(x,y)?.closest('a')?.getAttribute('href'),href:a.getAttribute('href')}})()
      };
    })()`);
    assert.equal(blank.titleHref, '#/apps/board', `primary app title link at ${width}px`);
    assert(blank.cardPoint, `blank card surface is hit by the primary native link at ${width}px`);
    assert(blank.rowPoint, `blank part of the instance row remains hit by the primary link at ${width}px`);
    assert(blank.instancePoint && blank.instancePoint.hit === blank.instancePoint.href, `instance link independently receives its hit at ${width}px`);
    await click(blank.cardPoint);
    await waitFor("location.hash==='#/apps/board'", `blank card activation opens the app at ${width}px`);
    await evaluate("location.hash='#/apps'; true");
    await waitFor("!!document.querySelector('.app-card .app-names a')", `AppCard list returns at ${width}px`);
    await click(blank.instancePoint);
    await waitFor(`location.hash==='${blank.instanceHref}'`, `instance link opens independently at ${width}px`);
    console.log(JSON.stringify({ width, primaryHref: blank.titleHref, cardBlankHit: true, instanceRowBlankHit: true, instanceHref: blank.instanceHref }));
  }

  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
  await command('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?theme=console&view=analytics-period-review#/analytics/overview` });
  await waitFor("!!document.querySelector('.console-disclosure>summary')", 'Overview disclosure loads at phone width');
  const trigger = await evaluate(`(() => {const s=document.querySelector('.console-disclosure>summary'),r=s.getBoundingClientRect(),token=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--size-touch'));return {height:r.height,min:getComputedStyle(s).minBlockSize,token,hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===s}})()`);
  assert(trigger.height >= trigger.token && trigger.hit, `phone disclosure summary meets size-touch and receives its hit: ${JSON.stringify(trigger)}`);
  console.log(JSON.stringify({ phoneDisclosure: trigger }));
  ws.close();
} finally {
  chrome.kill('SIGTERM');
  await server.close();
}
