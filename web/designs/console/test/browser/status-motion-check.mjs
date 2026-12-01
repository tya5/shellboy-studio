import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
const port=19417, debugPort=19418, profile=await mkdtemp('/tmp/studio17-browser-');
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
 const base=`http://127.0.0.1:${port}/designs/console/test/browser/integration-fixture.html`;
 await until(async()=>(await fetch(base)).ok);
 for (const width of [390,768,1280]) for (const theme of ['console','light']) {
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:2,mobile:false});
  for (const [state,reduced] of [['running',false],['waiting',false],['completed',false],['running',true]]) {
   await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:reduced?'reduce':'no-preference'}]});
   const url=`${base}?theme=${theme}&state=${state}&reduce=${reduced}`;
   await call('Page.navigate',{url});
   const frame=await until(()=>evaluate(`(()=>{
    if(location.href!==${JSON.stringify(url)})return;
    const footer=document.querySelector('.conversation-status');
    if(!footer||matchMedia("(prefers-reduced-motion: reduce)").matches!==${reduced})return;
    const image=footer.querySelector('.character-status');
    const idle=footer.querySelector('[data-status="idle"]');
    const bar=footer.getBoundingClientRect();
    if(${state==='completed'}) {
     if(!idle)return;
     return {idle:idle.getAttribute('aria-label'),tooltip:idle.title,art:!!image,text:footer.textContent.trim(),bar:bar.height};
    }
    if(!image||(image.tagName==='IMG'&&(!image.complete||!image.naturalWidth)))return;
    const rect=image.getBoundingClientRect();
    const description=footer.querySelector('[data-status-description]');
    return {running:image.hasAttribute('data-running'),dots:image.querySelectorAll('circle').length,x:rect.x,y:rect.y,width:rect.width,height:rect.height,bar:bar.height,
     text:footer.textContent,
     fixedFields:[...footer.querySelectorAll('.conversation-status-facts > span')].every(node=>{const r=node.getBoundingClientRect();return r.left>=bar.left&&r.right<=bar.right&&r.top>=bar.top&&r.bottom<=bar.bottom&&node.scrollWidth<=node.clientWidth+1})};
   })()`));
   if(state==='completed'){
    assert.deepEqual(frame,{idle:'No activity',tooltip:'No activity',art:false,text:'',bar:40});
    console.log(JSON.stringify({width,theme,state,footerHeight:frame.bar,idle:frame.idle}));
    continue;
   }
   assert.equal(frame.running,state==='running');
   assert.equal(frame.dots,3);
   assert.equal(frame.width,24);assert.equal(frame.height,24);
   if(state==='running') {
    assert(frame.bar>=40);
    // Long descriptions intentionally truncate; the separate narrow-width witness checks strip geometry and facts.
   } else assert.equal(frame.bar,40);
   assert(frame.fixedFields,`${width}/${theme}/${state}: clipped fact`);
   if(state==='running'){
    assert(frame.text.includes('2+ tools') && frame.text.includes('Verify query ranking') && frame.text.includes('1m'));
   }
   if(width!==390)continue;
   const frames=new Set();
   for(let i=0;i<8;i++){
    const shot=await call('Page.captureScreenshot',{format:'png',clip:{x:frame.x,y:frame.y,width:24,height:24,scale:1}});
    frames.add(shot.data);
    await delay(110);
   }
   assert.equal(frames.size>1,state==='running'&&!reduced,`${theme}/${state}/${reduced}: ${frames.size} distinct artwork frames`);
   console.log(JSON.stringify({width,theme,state,reduced,distinctFrames:frames.size,footerHeight:frame.bar}));
  }
 }
 // Narrow long descriptions retain the normal one-row height and visibly share the row with both facts.
 for(const width of [390,320]) {
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:2,mobile:false});
  const normalUrl=`${base}?state=running&theme=light&width=${width}`;
  await call('Page.navigate',{url:normalUrl});
  const normal=await until(()=>evaluate(`(()=>{
    if(location.href!==${JSON.stringify(normalUrl)})return;
    const bar=document.querySelector('.conversation-status');
    const facts=bar?.querySelector('.conversation-status-facts');
    if(!bar||!facts||!bar.querySelector('[data-run-elapsed]')||![...facts.children].some(el=>el.textContent.trim()==='2+ tools'))return;
    return bar.getBoundingClientRect().height;
  })()`));
  const longUrl=`${base}?state=running&long-run-description&theme=light&width=${width}`;
  await call('Page.navigate',{url:longUrl});
  const run=await until(()=>evaluate(`(()=>{
    if(location.href!==${JSON.stringify(longUrl)})return;
    const bar=document.querySelector('.conversation-status');
    const description=bar?.querySelector('[data-status-description]');
    const facts=bar?.querySelector('.conversation-status-facts');
    if(!description?.textContent.includes('regression corpus')||!facts)return;
    const b=bar.getBoundingClientRect();
    const count=[...facts.children].find(el=>el.textContent.trim()==='2+ tools');
    const elapsed=bar.querySelector('[data-run-elapsed]');
    const visible=el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom&&el.scrollWidth<=el.clientWidth+1};
    const cr=count?.getBoundingClientRect(), er=elapsed?.getBoundingClientRect();
    return {height:b.height,countVisible:!!count&&visible(count),elapsedVisible:!!elapsed&&!!elapsed.textContent.trim()&&visible(elapsed),sameRow:!!cr&&!!er&&Math.abs(cr.top-er.top)<1&&Math.abs(cr.bottom-er.bottom)<1};
  })()`));
  assert.equal(run.height,normal,`${width}: long description preserves the normal one-row strip height`);
  assert(run.countVisible,`${width}: tool count is visible inside the strip`);
  assert(run.elapsedVisible,`${width}: elapsed value is visible inside the strip`);
  assert(run.sameRow,`${width}: count and elapsed share the same row`);
 }
 // Send keeps its name and exposes its shortcut separately, including before a draft is typed.
 const composerUrl = `${base}?view=simple-composer&theme=light`;
 await call('Page.navigate',{url:composerUrl});
 const sendSelector = '.composer-row button[aria-label="Send"]';
 const shortcut = 'Enter to send, Shift+Enter for a new line';
 await until(()=>evaluate(`location.href===${JSON.stringify(composerUrl)} && !!document.querySelector(${JSON.stringify(sendSelector)})`));
 const sendAX = async () => {
  const {root} = await call('DOM.getDocument');
  const {nodeId} = await call('DOM.querySelector',{nodeId:root.nodeId,selector:sendSelector});
  const {nodes} = await call('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
  return nodes[0];
 };
 const emptySend = await sendAX();
 assert.equal(emptySend.name?.value,'Send');
 assert.equal(emptySend.description?.value,shortcut);
 assert(emptySend.properties?.some(prop=>prop.name==='disabled' && prop.value.value===true));
 await evaluate(`document.querySelector('#composer').focus()`);
 await call('Input.insertText',{text:'Browser shortcut witness'});
 await until(()=>evaluate(`!document.querySelector(${JSON.stringify(sendSelector)}).disabled`));
 for(let i=0;i<8;i++) {
  if(await evaluate(`document.activeElement.matches(${JSON.stringify(sendSelector)})`)) break;
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
 }
 assert(await evaluate(`document.activeElement.matches(${JSON.stringify(sendSelector)})`));
 assert.equal(await evaluate(`document.querySelector('[role="tooltip"]:popover-open')?.textContent`),shortcut);

 // #252: the recovery Notice sits above the composer, without truncating the Retry warning.
 for (const width of [390,768,1280]) {
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:2,mobile:false});
  const url=`${base}?state=recovery&width=${width}`;
  await call('Page.navigate',{url});
  const note=await until(()=>evaluate(`(()=>{
   if(location.href!==${JSON.stringify(url)})return;
   const footer=document.querySelector('.conversation-status'), note=document.querySelector('[data-retry-note]');
   const notice=note?.closest('.notice'), composer=document.querySelector('.dock .composer-root');
   const retry=notice&&[...notice.querySelectorAll('button')].find(b=>b.textContent.trim()==='Retry');
   if(!footer||!note||!retry||!composer)return;
   const bar=footer.getBoundingClientRect(), box=note.getBoundingClientRect(), button=retry.getBoundingClientRect();
   return {text:note.textContent,bar:bar.height,below:box.top>=bar.bottom-1&&notice.getBoundingClientRect().bottom<=composer.getBoundingClientRect().top+1,fits:note.scrollWidth<=note.clientWidth+1&&box.right<=innerWidth,
    lines:Math.round(box.height/parseFloat(getComputedStyle(note).lineHeight)),retryShown:button.right<=notice.getBoundingClientRect().right+1&&retry.scrollWidth<=retry.clientWidth+1};
  })()`));
  assert.equal(note.text,'Retrying sends the request again and may be charged again. Saved tool results are not run again.');
  assert.equal(note.bar,40,`${width}: status line is one line`);
  assert(note.below&&note.fits&&note.retryShown,`${width}: ${JSON.stringify(note)}`);
  console.log(JSON.stringify({width,state:'recovery',footerHeight:note.bar,noteLines:note.lines}));
 }
 for (const width of [390,768,1280]) {
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:2,mobile:false});
  const url=`${base}?view=footer-lifecycle&width=${width}`;
  await call('Page.navigate',{url});
  await until(()=>evaluate(`location.href===${JSON.stringify(url)} && typeof window.publishFooterState==='function' && !!document.querySelector('.conversation-status')`));
  await evaluate(`(() => {
   const footer=document.querySelector('.conversation-status');
   const life=window.footerLifecycle={footer,removed:false,height:footer.getBoundingClientRect().height};
   life.observer=new MutationObserver(records=>{
    if(records.some(record=>[...record.removedNodes].some(node=>node===footer||node.contains(footer))))life.removed=true;
   });
   life.observer.observe(document.getElementById('app'),{subtree:true,childList:true});
  })()`);
  const snapshot=()=>evaluate(`(() => {
   const life=window.footerLifecycle, nodes=document.querySelectorAll('.conversation-status');
   const footer=nodes[0], style=getComputedStyle(footer);
   return {same:footer===life.footer,connected:footer.isConnected,removed:life.removed,count:nodes.length,
    height:footer.getBoundingClientRect().height,baseline:life.height,nowrap:style.whiteSpace,flexWrap:style.flexWrap,
    text:footer.textContent.trim(),art:!!footer.querySelector('.character-status'),idle:footer.querySelector('[data-status=idle]')?.getAttribute('aria-label')};
  })()`);
  const verified=[];
  const check=async(stage, expectedText)=>{
   const fact=await snapshot();
   assert(fact.same&&fact.connected&&!fact.removed,`${width}/${stage}: footer was replaced or detached`);
   assert.equal(fact.count,1);assert.equal(fact.height,40);assert.equal(fact.height,fact.baseline);
   assert.equal(fact.nowrap,'nowrap');assert.equal(fact.flexWrap,'nowrap');
   if(expectedText==='') {assert.equal(fact.text,'');assert.equal(fact.art,false);}
   else {assert(fact.text.includes(expectedText),`${width}/${stage}: ${fact.text}`);assert(fact.art);}
   assert.equal(fact.idle,stage==='completed'?'No activity':undefined);
   verified.push(stage);
  };
  for (const [state,text] of [['not_started',''],['running','Running tools'],['completed',''],['not_started','']]) {
   assert.equal(await evaluate(`publishFooterState('${state}')`),state);
   await check(state,text);
  }
  await evaluate('loadUnknownFooterThread()');
  await until(()=>evaluate(`!!document.querySelector('.convo [aria-label="Loading conversation"]')`));
  await check('loading','');
  await evaluate('disconnectFooter()');
  await until(()=>evaluate(`document.querySelector('.status')?.textContent.includes('Reconnecting')`));
  await check('disconnect','');
  await evaluate('window.footerLifecycle.observer.disconnect()');
  console.log(JSON.stringify({width,sameFooter:true,footerHeight:40,lifecycle:verified}));
 }

}finally{
 ws?.close();for(const p of [chrome,vite])if(p.exitCode===null){const done=new Promise(resolve=>p.once('exit',resolve));p.kill('SIGTERM');await done.catch(()=>{})}await rm(profile,{recursive:true,force:true});
}
