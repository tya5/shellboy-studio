import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launchChrome } from '../../tools/chrome-pipe.mjs';
const require = createRequire(resolve('web/package.json'));
const { build, preview } = await import(pathToFileURL(require.resolve('vite')));
if(process.argv.length!==3) throw Error('Pass a new evidence directory outside the checkout');
const requested=resolve(process.argv[2]);
const out=join(await realpath(dirname(requested)),basename(requested));
const checkout=await realpath(process.cwd());
if(out===checkout || out.startsWith(checkout+sep)) throw Error('Keep captures outside Git');
await mkdir(out);
const temp=await mkdtemp(join(tmpdir(),'studio-507-'));
const deadline=AbortSignal.timeout(180000);
let server,browser,onLifecycle,onBrowserFailure;
async function navigate(call,url){
 deadline.throwIfAborted();
 let loader,frame;
 const loaded=new Map();
 const complete=new Promise((resolve,reject)=>{
  onBrowserFailure=reject;
  onLifecycle=event=>{
   if(event.name!=='load') return;
   loaded.set(event.loaderId,event.frameId);
   if(event.loaderId===loader && event.frameId===frame) resolve();
  };
 });
 const abort=()=>onBrowserFailure(deadline.reason);
 deadline.addEventListener('abort',abort,{once:true});
 try {
  await Promise.all([complete,(async()=>{
   const result=await call('Page.navigate',{url});
   if(result.errorText || !result.loaderId) throw Error(result.errorText ?? 'Navigation did not start a new document');
   ({loaderId:loader,frameId:frame}=result);
   if(loaded.get(loader)===frame) onLifecycle({name:'load',loaderId:loader,frameId:frame});
  })()]);
 } finally {
  deadline.removeEventListener('abort',abort);
  onLifecycle=onBrowserFailure=undefined;
 }
}
try {
 const options={outDir:join(temp,'dist'),rolldownOptions:{input:'looks/507-mock-v3/index.html'}};
 await build({configFile:false,oxc:{jsx:{runtime:'automatic',importSource:'preact'}},build:options,logLevel:'warn'});
 server=await preview({configFile:false,build:options,preview:{host:'127.0.0.1',port:0}});
 let sessionId;
 browser=launchChrome(process.env.STUDIO_MOCK_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',join(temp,'profile'),e=>{
  if(e.sessionId!==sessionId) return;
  if(e.method==='Page.lifecycleEvent') onLifecycle?.(e.params);
  if(e.method==='Runtime.exceptionThrown') console.error(JSON.stringify(e.params));
 },deadline,error=>onBrowserFailure?.(error));
 ({sessionId}=await browser.attachStartupPage());
 const call=(method,params)=>browser.call(method,params,sessionId);
 await call('Page.enable'); await call('Page.setLifecycleEventsEnabled',{enabled:true}); await call('Runtime.enable');
 const ev=async(expression)=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 for(const width of [1280,390]) for(const scene of ['paging','settings','instruction-heading','instruction-save','instruction-remove','embedding']){
  await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width===390});
  await call('Emulation.setTouchEmulationEnabled',{enabled:width===390});
  const data={};
  async function open(){
   await navigate(call,`${server.resolvedUrls.local[0]}looks/507-mock-v3/index.html?scene=${scene}`);
   await ev('document.fonts.ready.then(()=>true)');
   return ev('window.study.open()');
  }
  async function capture(stage){
   const height=await ev('Math.max(document.documentElement.scrollHeight,window.innerHeight)');
   const image=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height,scale:1}});
   const png=Buffer.from(image.data,'base64');
   await writeFile(join(out,`${scene}-${width}-${stage}.png`),png);
   return png;
  }
  const enabled=data['before-enabled']=await open();
  const enabledPNG=await capture('before-enabled');
  const setup={paging:['Show more','More from Local owner','Refresh'],settings:['Change working directory','Browse the Core computer','Cancel','Save','Reset to default','Undo'],embedding:['Turn on embeddings'],'instruction-heading':['Add instruction']};
  const keys=enabled.buttons.filter(b=>setup[scene]?.some(label=>b.key.endsWith(`|${label}`))).map(b=>b.key);
  assert.equal(keys.length,{paging:9,settings:10,embedding:1,'instruction-heading':1,'instruction-save':0,'instruction-remove':0}[scene]);
  // Footer plates are negative evidence: no reachable Save/Remove to transition.
  const blocked=data['before-blocked']=await ev(`window.study.baseline(${JSON.stringify(keys.length?keys:['instructions|thread.instructions|Add instruction'])})`);
  await capture('before-blocked');
  data['after-enabled']=await open();
  assert.deepEqual(await capture('after-enabled'),enabledPNG,'enabled plate changed');
  if(!keys.length){
   data['after-blocked']=await ev("window.study.baseline(['instructions|thread.instructions|Add instruction'])");
   await capture('after-blocked');
   await writeFile(join(out,`${scene}-${width}.json`),JSON.stringify(data,null,2));
   console.log('CAPTURED',scene,width);
   continue;
  }
  const after=data['after-blocked']=await ev(`window.study.project(${JSON.stringify(blocked)},${JSON.stringify(keys)})`);
  for(const b of after.buttons){
   const old=enabled.buttons.find(e=>e.key===b.key);
   assert(old, b.key);
   assert(b.box.every((v,i)=>Math.abs(v-old.box[i])<=.03),`button shifted inside its owner: ${b.key}`);
   b.viewportDelta=b.viewportBox.slice(0,2).map((v,i)=>v-old.viewportBox[i]);
   b.ownerDelta=b.origin.map((v,i)=>v-old.origin[i]);
  }
  assert(after.notices.every(n=>n.fits && n.lines>0 && n.icon && n.background!=='rgba(0, 0, 0, 0)'),JSON.stringify(after.notices));
  assert.equal(after.notices.flatMap(n=>n.actions).length,keys.length);
  for(const notice of after.notices){
   assert.equal(notice.announced,blocked.statuses.find(s=>s.surface===notice.surface)?.text);
  }
  for(const f of after.focus){
   assert(f.focusedBefore&&f.focusedBlocked&&f.focusedRecovered&&f.reason,f.key);
   assert.equal(f.busyBlocked,blocked.buttons.find(b=>b.key===f.key).busy,f.key);
   assert.equal(f.busyRecovered,enabled.buttons.find(b=>b.key===f.key).busy,f.key);
  }
  await capture('after-blocked');
  await writeFile(join(out,`${scene}-${width}.json`),JSON.stringify(data,null,2));console.log('CAPTURED',scene,width);
 }
}catch(error){console.error(error);process.exitCode=1;}finally{
 try { if(browser) await browser.close(); }
 finally {
  try { if(server) await new Promise(r=>server.httpServer.close(r)); }
  finally { await rm(temp,{recursive:true,force:true}); }
 }
}
