import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.DEBUG_PORT ?? 19332);
const appPort = Number(process.env.FIXTURE_PORT ?? 19333);
const browserDir = fileURLToPath(new URL('.', import.meta.url));
const webRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const vite = spawn(process.execPath, [join(webRoot, 'node_modules/vite/bin/vite.js'), '--config', join(browserDir, 'vite.config.mjs'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort'], { cwd: webRoot, stdio: 'ignore' });
const browser = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome = spawn(browser, ['--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run', '--use-mock-keychain', '--password-store=basic', '--user-data-dir=' + join(tmpdir(), `studio-drawer-popovers-${process.pid}`), '--remote-debugging-port=' + port, '--remote-allow-origins=*', 'about:blank'], { stdio: 'ignore' });
try {
  let serverReady = false;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html`)).ok) { serverReady = true; break; } } catch {} await new Promise(r => setTimeout(r, 100)); }
  if (!serverReady) throw new Error('Vite fixture did not start');
  let targets;
  for (let i = 0; i < 100; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  if (!targets) throw new Error('Chrome did not start');
  const ws = new WebSocket(targets.find(target => target.type === 'page' && target.url === 'about:blank').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  ws.onmessage = ({ data }) => { const message = JSON.parse(data); if (!message.id) return; const waiter = pending.get(message.id); pending.delete(message.id); message.error ? waiter.reject(Error(message.error.message)) : waiter.resolve(message.result); };
  const command = (method, params = {}) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  await command('Accessibility.enable');
  const evaluate = async expression => { const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails)); return result.result.value; };
  const waitFor = async expression => { for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); } throw Error(`Timed out waiting for ${expression}`); };
  const clickPoint = async ({ x, y }) => { await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }); };
  const buttonPoint = async name => evaluate(`(() => { const button=[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(name)}); if(!button) throw Error('Missing drawer button: '+${JSON.stringify(name)}); const r=button.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  const openButton = async name => {
    const opener = await buttonPoint(name);
    await clickPoint(opener);
    await waitFor("(() => { const m=document.querySelector('[role=menu]'),i=m?.querySelector('[role=menuitem],[role=menuitemcheckbox]'); if(!m||!i) return false; const r=i.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return r.width>0&&r.height>0&&(top===i||i.contains(top)); })()");
  };
  const witnessMenuItem = async (openerName, role, itemName) => {
    const { nodes } = await command('Accessibility.getFullAXTree');
    const item = nodes.find(node => node.role?.value === role && node.name?.value === itemName);
    if (!item?.backendDOMNodeId) throw new Error(`Missing AX ${role} named ${itemName}`);
    const { object } = await command('DOM.resolveNode', { backendNodeId: item.backendDOMNodeId });
    const witness = await command('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function(){ const dialog=document.querySelector('.side'); const r=this.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2,top=document.elementFromPoint(x,y); return {name:${JSON.stringify(itemName)},role:${JSON.stringify(role)},insideModal:dialog.matches(':modal')&&dialog.contains(this),itemOwnCenter:{x,y},isOwnCenter:top===this||this.contains(top)}; }`,
      returnByValue: true,
    });
    if (!witness.result.value.insideModal || !witness.result.value.isOwnCenter) throw new Error(`AX item is not painted above drawer at its own center: ${JSON.stringify(witness.result.value)}`);
    console.log(JSON.stringify(witness.result.value));
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
    await waitFor(`!document.querySelector('[role=menu]') && document.querySelector('.side')?.matches(':modal') && document.querySelector('button[aria-label="${openerName}"]')===document.activeElement`);
  };

  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await command('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar&lang=ja#/conversation/lead` });
  const chip = `document.querySelector('#thread-sidebar a[href="#/conversation/parent"]')?.closest('[data-thread-row]')?.querySelector('button[aria-expanded]')`;
  await waitFor(`!!(${chip})?.getClientRects().length`);
  const { result: { objectId } } = await command('Runtime.evaluate', { expression: chip });
  const { nodes } = await command('Accessibility.getPartialAXTree', { objectId, fetchRelatives: false });
  const name = nodes.find(node => node.role?.value === 'button')?.name?.value;
  const counts = await evaluate(`Array.from((${chip}).querySelectorAll('[data-icon-label]'), label => label.textContent)`);
  if (!name || !counts.length || counts.some(count => !count || !name.includes(count))) throw new Error('Descendant button does not name the counts it displays');
  const visibleExplanation = `Array.from(document.querySelectorAll(':popover-open')).some(tip => tip.innerText === ${JSON.stringify(name)} && tip.checkVisibility())`;
  if (await evaluate(visibleExplanation)) throw new Error('Descendant explanation starts open');
  const point = await evaluate(`(() => { const r = (${chip}).getBoundingClientRect(); return { x: r.x+r.width/2, y: r.y+r.height/2 }; })()`);
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await waitFor(visibleExplanation);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await waitFor(`!(${visibleExplanation})`);
  console.log('Descendant chip explanation opens on hover and dismisses with Escape');

  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await command('Page.navigate', { url: `http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?view=sidebar&theme=light#/conversation/lead` });
  await waitFor("!!document.querySelector('.app .shell') && !!document.querySelector('.side')");
  await clickPoint(await buttonPoint('Open thread list'));
  await waitFor("document.querySelector('.side')?.matches(':modal')");

  await openButton('Thread row menu');
  await witnessMenuItem('Thread row menu', 'menuitem', 'Archive');

  await openButton('Filters');
  await witnessMenuItem('Filters', 'menuitem', 'Awaiting you');

  await openButton('Thread list actions');
  await witnessMenuItem('Thread list actions', 'menuitem', 'Select Threads');

  ws.close();
} finally { chrome.kill('SIGTERM'); vite.kill('SIGTERM'); }
