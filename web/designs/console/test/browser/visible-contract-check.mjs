import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { mkdtemp } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const port=Number(process.env.DEBUG_PORT ?? 19573);
const server=await createServer({configFile:false,oxc:{jsx:{runtime:'automatic',importSource:'preact'}},optimizeDeps:{noDiscovery:true,include:['preact','preact/hooks','preact/jsx-dev-runtime','@preact/signals','@preact/signals-core','markdown-it','qrcode-generator']},root:fileURLToPath(new URL('../../../../',import.meta.url)),server:{host:'127.0.0.1',port:0}});
await server.listen();
const appPort=server.httpServer.address().port;
const out=await mkdtemp(join(tmpdir(),'studio-s7-visible-'));
console.log(JSON.stringify({out}));
const records=[];const errors=[];
const suite=process.env.VISIBLE_SUITE??'handoff';
const browser=process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chrome=spawn(browser,['--headless','--disable-gpu','--disable-extensions','--no-first-run','--use-mock-keychain','--password-store=basic','--user-data-dir='+join(tmpdir(),`studio-toolbar-${process.pid}`),'--remote-debugging-port='+port,'--remote-allow-origins=*','about:blank'],{stdio:'ignore'});
try {
  let info; for(let n=0;n<100;n++){try {info=await (await fetch(`http://127.0.0.1:${port}/json`)).json();break}catch{await new Promise(r=>setTimeout(r,100))}}
  if(!info) throw Error('Chrome did not start');
  const ws=new WebSocket(info.find((target)=>target.type==='page' && target.url==='about:blank').webSocketDebuggerUrl); await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
  let id=0;const waiting=new Map();ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.method==='Log.entryAdded')console.log('LOG',JSON.stringify(m.params));if(m.method==='Runtime.exceptionThrown')errors.push(m.params);if(m.id){const p=waiting.get(m.id);waiting.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
  const cmd=(method,params={})=>new Promise((resolve,reject)=>{const i=++id;waiting.set(i,{resolve,reject});ws.send(JSON.stringify({id:i,method,params}))});
  const evaluate=async(expression)=>{let r=await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
  await cmd('Runtime.enable'); await cmd('Page.enable');
  for(const width of [1280,390]){
    await cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390});
    if (suite === 'analytics-loading') {
      await cmd('Page.navigate', {url:`http://127.0.0.1:${appPort}/designs/console/test/browser/integration-fixture.html?state=analytics-loading&width=${width}#/analytics/overview`});
      let ready = false;
      for (let n = 0; n < 100; n++) {
        if (await evaluate(`typeof window.releaseAnalyticsPage === 'function' && [...document.querySelectorAll('button')].some(b => b.innerText === 'Stop')`)) { ready = true; break; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert(ready, 'Analytics displays a Stop button while its usage page is held');
      const measure = `(() => Object.fromEntries([...document.querySelectorAll('[role="group"][aria-labelledby]')].map(card => {
        const label = document.getElementById(card.getAttribute('aria-labelledby'));
        const sizes = [...card.querySelectorAll('*')].filter(e => e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())).map(e => parseFloat(getComputedStyle(e).fontSize));
        return [label.innerText, {label:parseFloat(getComputedStyle(label).fontSize), largest:Math.max(...sizes)}];
      })))()`;
      const loading = await evaluate(measure);
      await evaluate('window.releaseAnalyticsPage()');
      const settled = await evaluate(measure);
      for (const name of ['Effective tokens', 'Cache rate', 'Summary cost', 'Compaction events']) {
        assert.equal(loading[name]?.largest, loading[name]?.label, `${name}: loading text does not use headline size`);
        assert(settled[name]?.largest > loading[name]?.largest, `${name}: returned number has visual emphasis`);
      }
      console.log(`Analytics loading: four named cards pass relative typography at ${width}px`);
      continue;
    }
    await cmd('Page.navigate',{url:`http://127.0.0.1:${appPort}/designs/console/test/browser/projection24-actual-fixture.html`});
    let loaded=false;for(let n=0;n<100;n++){await new Promise(r=>setTimeout(r,50));if(await evaluate("typeof window.runActual==='function'")){loaded=true;break;}}
    assert(loaded,'normalized DOM fixture ready');let result;try{result=await evaluate('window.runActual()')}catch(error){const trace=await evaluate('window.actualTrace ?? null');await writeFile(join(out,`error-${width}.json`),JSON.stringify({error:String(error),trace},null,2));throw error;}
    await writeFile(join(out,`result-${width}.json`),JSON.stringify(result,null,2));
    assert(result.boundaries.every(b=>b.result==='obsolete'&&b.consume===0&&b.write===0&&b.capture===0),'actual obsolete effects zero');
    assert(result.consume.observed&&result.consume.successful===1&&result.consume.bad===false&&result.consume.twice===false,'observed actual pending request consumes once');
    assert(result.production?.beforeMatching===1&&result.production.beforeForeign===1&&result.production.planSaved===1&&result.production.planLiveMatching===0&&result.production.planLiveForeign===1&&result.production.planLiveMissing===1&&result.production.planLiveDifferent===1&&result.production.acceptedCurrent===true&&result.production.matchingLive===0,'production accepted plan/live retirement');
    const record={width,samples:result.samples.length,failures:result.failures,boundaries:result.boundaries,consume:result.consume,production:result.production};records.push(record);console.log(JSON.stringify(record));
    await writeFile(join(out,`dom-${width}.json`),JSON.stringify(result,null,2));const shot=await cmd('Page.captureScreenshot',{format:'png'});await writeFile(join(out,`dom-${width}.png`),Buffer.from(shot.data,'base64'));
  }
  await writeFile(join(out,'summary.json'),JSON.stringify({records,errors},null,2));
  assert.equal(errors.length,0,'browser runtime errors');
  assert.equal(records.filter(r=>r.failures.length).length,0,'visible acceptance failures; see summary');
  ws.close();
} finally {chrome.kill('SIGTERM');await server.close();}
