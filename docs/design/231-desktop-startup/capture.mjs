// Adapted from .local/claude/capture-uiux.mjs: isolated Chrome + loopback + CDP.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
const html = new URL('./mock.html', import.meta.url), shots = new URL('./shots/', import.meta.url);
await mkdir(shots, {recursive: true});
const body = await readFile(html);
const server = createServer((_, response) => response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(body));
server.listen(0,'127.0.0.1'); await once(server,'listening');
const profile = await mkdtemp(join(tmpdir(),'studio-look231-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--disable-gpu','--disable-extensions','--no-first-run','--use-mock-keychain','--password-store=basic','--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'],{stdio:'ignore'});
const closed = once(chrome,'close'); let ws;
try {
  const wait = async fn => { for (let i=0;i<120;i++){try{const result=await fn();if(result)return result;}catch{} await new Promise(r=>setTimeout(r,50));} throw Error('Timed out'); };
  const targets = await wait(async()=>{const port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];return await (await fetch(`http://127.0.0.1:${port}/json`)).json();});
  ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl); await once(ws,'open'); let n=0; const pending=new Map();
  ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.id){const [ok,no]=pending.get(m.id);pending.delete(m.id);m.error?no(Error(m.error.message)):ok(m.result);}};
  const cmd=(method,params={})=>new Promise((ok,no)=>{const id=++n;pending.set(id,[ok,no]);ws.send(JSON.stringify({id,method,params}));});
  const ev=async expression=>(await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
  await cmd('Page.enable'); await cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  const local=new Set(['settings','storage','missing','port','server','verify','directory','browser']);
  const names=['starting','exited','locked',...local,'server-handoff','attach','config','spawn','warning'];
  let count=0;
  for(const os of ['windows','macos']) for(const name of names){
    const handoff = name === 'server-handoff';
    const manual = local.has(name);
    const url=new URL((manual || handoff)?html.href:`http://127.0.0.1:${server.address().port}/mock.html`);url.searchParams.set('os',os);url.searchParams.set('case',handoff?'server':name);
    if(handoff) url.searchParams.set('handoff','authorized');
    await cmd('Page.navigate',{url:url.href});
    await wait(()=>ev(`location.href === ${JSON.stringify(url.href)} && document.documentElement.dataset.ready === 'true'`));
    if(!await ev(`document.documentElement.scrollWidth === innerWidth && document.getElementById('cause').textContent.length > 0 && !document.getElementById('copy').hidden && ((document.getElementById('end')?.hidden ?? true) === ${name!=='locked'})`)) throw Error(`Invalid layout/actions ${os}/${name}`);
    const shot=async label=>{const result=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(new URL(`${label}-${os}.png`,shots),Buffer.from(result.data,'base64'));count++;};
    await shot(name);
    if(name==='locked'){
      if(!await ev(`document.getElementById('end').click(); document.activeElement.value === 'cancel' && document.querySelector('dialog').open`)) throw Error('Missing cancel-first confirmation');
      await shot('confirmation');
      await ev(`document.querySelector('dialog button[value=cancel]').click()`);
      await wait(()=>ev(`document.activeElement.id === 'end' && !document.querySelector('dialog').open`));
      await ev(`document.getElementById('end').click(); document.querySelector('dialog button[value=end]').click()`);
      await wait(()=>ev(`document.getElementById('feedback').textContent.includes('No process was ended')`));
    }
    if(manual) {
      if(!await ev(`!Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === 'Retry') && document.getElementById('next').textContent.trim() && document.getElementById('copy').getClientRects().length`)) throw Error('Manual recovery must show instructions and Copy details, without Retry');
    } else {
      if(!await ev(`const retry = document.getElementById('retry'); retry.getClientRects().length && !retry.disabled`)) throw Error('Retry unavailable');
    }
  }
  console.log(JSON.stringify({count,width:1440,height:900,theme:'light'}));
} finally {ws?.close();chrome.kill('SIGTERM');await closed;await rm(profile,{recursive:true,force:true});await new Promise(r=>server.close(r));}
