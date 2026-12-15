import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launchChrome } from '../../tools/chrome-pipe.mjs';
const require = createRequire(resolve('web/package.json'));
const { build, preview } = await import(pathToFileURL(require.resolve('vite')));
const temp = await mkdtemp(join(tmpdir(),'studio-507-'));
if(process.argv.length!==3) throw Error('Pass a new evidence directory outside the checkout');
const out=resolve(process.argv[2]);
if(out===process.cwd() || out.startsWith(process.cwd()+sep)) throw Error('Keep captures outside Git');
await mkdir(out);
const deadline=AbortSignal.timeout(180000);
let server,browser,onload;
function pageLoad(){
 return new Promise((done,reject)=>{
  deadline.throwIfAborted();
  const abort=()=>{onload=undefined;reject(deadline.reason);};
  deadline.addEventListener('abort',abort,{once:true});
  onload=()=>{onload=undefined;deadline.removeEventListener('abort',abort);done();};
 });
}
try {
 const options={outDir:join(temp,'dist'),rolldownOptions:{input:'looks/507-mock-v2/index.html'}};
 await build({configFile:false,oxc:{jsx:{runtime:'automatic',importSource:'preact'}},build:options,logLevel:'warn'});
 server=await preview({configFile:false,build:options,preview:{host:'127.0.0.1',port:0}});
 browser=launchChrome(process.env.STUDIO_MOCK_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',join(temp,'profile'),e=>{if(e.method==='Page.loadEventFired')onload?.(); if(e.method==='Runtime.exceptionThrown')console.error(JSON.stringify(e.params));},deadline);
 const {sessionId}=await browser.attachStartupPage();
 const call=(method,params)=>browser.call(method,params,sessionId);
 await call('Page.enable'); await call('Runtime.enable');
 const ev=async(expression)=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 for(const width of [1280,390]) for(const scene of ['paging','settings','instruction-heading','instruction-save','instruction-remove','embedding']){
  await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width===390});
  await call('Emulation.setTouchEmulationEnabled',{enabled:width===390});
  const data={};
  async function open(){
   const loaded=new Promise(r=>onload=r);
   await call('Page.navigate',{url:`${server.resolvedUrls.local[0]}looks/507-mock-v2/index.html?scene=${scene}`});
   await loaded;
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
  assert(after.notices.every(n=>n.fits && n.lines===1),JSON.stringify(after.notices));
  assert.equal(after.notices.flatMap(n=>n.actions).length,keys.length);
  for(const f of after.focus){
   assert(f.focusedBefore&&f.focusedBlocked&&f.focusedRecovered&&f.reason,f.key);
   assert.equal(f.busyBlocked,blocked.buttons.find(b=>b.key===f.key).busy,f.key);
   assert.equal(f.busyRecovered,enabled.buttons.find(b=>b.key===f.key).busy,f.key);
  }
  await capture('after-blocked');
  await writeFile(join(out,`${scene}-${width}.json`),JSON.stringify(data,null,2));console.log('CAPTURED',scene,width);
 }
}catch(error){console.error(error);process.exitCode=1;}finally{if(browser)await browser.close();if(server)await new Promise(r=>server.httpServer.close(r));await rm(temp,{recursive:true,force:true});}
