import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
const port=19693, debugPort=19694, profile=await mkdtemp('/tmp/studio296-button-profile-');
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--config','designs/console/test/browser/vite.config.mjs','--host','127.0.0.1','--port',String(port),'--strictPort'],{stdio:'ignore'});
const chrome=spawn(process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--disable-gpu','--disable-extensions','--no-first-run','--use-mock-keychain','--password-store=basic',`--user-data-dir=${profile}`,`--remote-debugging-port=${debugPort}`,'--remote-allow-origins=*','about:blank'],{stdio:'ignore'});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){let last;for(let i=0;i<120;i++){try{const v=await fn();if(v)return v;last=v;}catch(error){last=String(error)}await delay(100)}throw Error('timed out waiting for browser fixture: '+JSON.stringify(last));}
let ws;
try{
 const target=await until(async()=>(await(await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(x=>x.type==='page'));
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
 let seq=0;const pending=new Map();ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.method==='Runtime.exceptionThrown'||m.method==='Log.entryAdded')console.error(JSON.stringify(m));if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
 const call=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 await call('Runtime.enable');await call('Log.enable');await call('Page.enable');

 const url = `http://127.0.0.1:${port}/designs/console/test/browser/button-reason-fixture.html`;
 await until(async () => (await fetch(url)).ok);
 await call('Page.navigate', { url });
 const button = `document.querySelector('button[aria-label="Refresh"]')`;
 await until(() => evaluate(`!!${button}`));
 const key = async (key, windowsVirtualKeyCode) => {
  for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode, ...(type === 'keyDown' && key === 'Enter' ? { text: '\r' } : {}) });
 };
 const bubbles = () => evaluate(`[...document.querySelectorAll(':popover-open')].map(node => node.textContent)`);
 await key('Tab', 9);
 assert(await evaluate(`document.activeElement === ${button}`));
 assert.deepEqual(await bubbles(), ['Refresh']);
 await key('Enter', 13);
 await until(() => evaluate(`${button}.getAttribute('aria-disabled') === 'true'`));
 assert(await evaluate(`document.activeElement === ${button} && !${button}.disabled`));
 assert.deepEqual(await bubbles(), ['Waiting for refresh']);
 assert(await evaluate(`document.getElementById(${button}.getAttribute('aria-describedby')).matches('[role="tooltip"]:popover-open')`));
 await key('Enter', 13);
 await key('Tab', 9);
 assert.deepEqual(await bubbles(), []);
 const point = await evaluate(`(() => { const r = ${button}.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
 await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
 assert.deepEqual(await bubbles(), ['Waiting for refresh']);
 for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
 assert.equal(await evaluate("document.querySelector('output').textContent"), '1');
 await evaluate("[...document.querySelectorAll('button')].find(node => node.textContent === 'Release fixture').click()");
 await until(() => evaluate(`!${button}.hasAttribute('aria-disabled')`));
 assert(await evaluate(`!${button}.hasAttribute('aria-describedby')`));
 assert.deepEqual(await bubbles(), ['Refresh']);
 console.log('Icon Button reason: keyboard focus, hover, description, and activation passed');
} finally {
 ws?.close();
 for (const process of [chrome, vite]) if (process.exitCode === null && process.signalCode === null) {
  const done = new Promise(resolve => process.once('exit', resolve));
  process.kill('SIGTERM');
  await done;
 }
 await rm(profile, { recursive: true, force: true });
}
