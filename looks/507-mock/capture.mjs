import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launchChrome } from './chrome.mjs';
const require = createRequire(resolve('web/package.json'));
const { build, preview } = await import(pathToFileURL(require.resolve('vite')));
const temp = await mkdtemp(join(tmpdir(),'studio-507-'));
const out = resolve('looks/507-mock/captures'); await mkdir(out,{recursive:true});
let server,browser,onload;
try {
 const options={outDir:join(temp,'dist'),rolldownOptions:{input:'looks/507-mock/index.html'}};
 await build({configFile:false,oxc:{jsx:{runtime:'automatic',importSource:'preact'}},build:options,logLevel:'warn'});
 server=await preview({configFile:false,build:options,preview:{host:'127.0.0.1',port:0}});
 browser=launchChrome('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',join(temp,'profile'),e=>{if(e.method==='Page.loadEventFired')onload?.(); if(e.method==='Runtime.exceptionThrown')console.error(JSON.stringify(e.params));},AbortSignal.timeout(180000));
 const {sessionId}=await browser.attachStartupPage();
 const call=(method,params)=>browser.call(method,params,sessionId);
 await call('Page.enable'); await call('Runtime.enable');
 const ev=async(expression)=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 for(const width of [1280,390]) for(const scene of process.argv.slice(2).length?process.argv.slice(2):['paging','settings','instruction-heading','instruction-save','instruction-remove','embedding']){
  await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width===390});
  await call('Emulation.setTouchEmulationEnabled',{enabled:width===390});
  const data={};
  for(const stage of ['before-enabled','before-blocked','after-enabled','after-blocked']){
   const loaded=new Promise(r=>onload=r); await call('Page.navigate',{url:`${server.resolvedUrls.local[0]}looks/507-mock/index.html?scene=${scene}`});await loaded;
   await ev('document.fonts.ready.then(()=>true)');
   await ev("window.study('open')");
   const candidates=data['before-blocked']?.filter(b=>b.caption && data['before-enabled'].some(e=>e.key===b.key&&!e.wrapped)).map(b=>b.key)??[];
   data[stage]=await ev(`window.study('${stage}',${JSON.stringify(candidates)})`);
   const height=await ev('Math.max(document.documentElement.scrollHeight,window.innerHeight)');
   const image=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width,height,scale:1}});
   await writeFile(join(out,`${scene}-${width}-${stage}.png`),Buffer.from(image.data,'base64'));
  }
  await writeFile(join(out,`${scene}-${width}.json`),JSON.stringify(data,null,2));console.log('CAPTURED',scene,width);
 }
}catch(error){console.error(error);process.exitCode=1;}finally{if(browser)await browser.close();if(server)await new Promise(r=>server.httpServer.close(r));await rm(temp,{recursive:true,force:true});}
