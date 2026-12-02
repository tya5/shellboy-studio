import {pathToFileURL} from 'node:url';
import {writeFile,readFile} from 'node:fs/promises';
const root=process.cwd();
const {preview}=await import(pathToFileURL(root+'/web/node_modules/vite/dist/node/index.js'));
const {launchChrome}=await import(pathToFileURL(root+'/tools/chrome-pipe.mjs'));
const proxy=Object.fromEntries(['/ws','/auth','/auth-mode','/guide-preference','/pairing','/apps'].map(p=>[p,{target:process.env.BRIDGE,changeOrigin:true,ws:p==='/ws',rewriteWsOrigin:true}]));
const app=await preview({configFile:false,root:root+'/web',preview:{host:'127.0.0.1',port:0,proxy}});
const c=launchChrome('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',process.env.PROFILE);
try {
 const {sessionId}=await c.attachStartupPage(); const cmd=(m,p)=>c.call(m,p,sessionId); await cmd('Page.enable',{}); await cmd('Runtime.enable',{});
 const ev=async (expression,awaitPromise=false)=>{const r=await cmd('Runtime.evaluate',{expression,awaitPromise,returnByValue:true});if(r.exceptionDetails) throw Error(r.exceptionDetails.text);return r.result.value;};
 const url=`http://127.0.0.1:${app.httpServer.address().port}/`;
 const turn=()=>ev('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))) )',true);
 const codes={Tab:9,Enter:13,' ':32,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Escape:27};
 async function key(key,modifiers=0){const x={key,code:key===' '?'Space':key,windowsVirtualKeyCode:codes[key],modifiers};await cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',...x}); if(key===' '||key==='Enter')await cmd('Input.dispatchKeyEvent',{type:'char',...x,text:key==='Enter'?'\r':' '});await cmd('Input.dispatchKeyEvent',{type:'keyUp',...x});await turn();}
 const css=await readFile(root+'/docs/design/267-touch-targets/mock.css','utf8');
 const dir=process.env.SHOTS;
 const menu='.conversation-header .row-menu-trigger > button';
 const composer='.composer-root textarea';
 const child='.children-chip > button[aria-expanded]';
 const compare='.check:has(input[type=checkbox])';
 async function ready(expr){for(let i=0;i<90;i++){if(await ev(expr)){await turn();return;}await new Promise(r=>setTimeout(r,80));}throw Error('Not ready: '+expr);}
 async function metrics(sel){return ev(`Array.from(document.querySelectorAll(${JSON.stringify(sel)})).map(e=>{const r=e.getBoundingClientRect(), hit=(x,y)=>e.contains(document.elementFromPoint(x,y));const x=r.x+r.width/2,y=r.y+r.height/2;return {x:r.x,y:r.y,w:r.width,h:r.height,hit44:[-21.5,21.5].flatMap(dx=>[-21.5,21.5].map(dy=>hit(x+dx,y+dy))),vertical44:[hit(x,y-21.5),hit(x,y+21.5)],outline:getComputedStyle(e).outline,offset:getComputedStyle(e).outlineOffset}})`);}
 async function shot(name){await turn();await writeFile(dir+'/'+name+'.png',Buffer.from((await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));}
 async function pair(name,sel,probe){const before=await metrics(sel);if(!before.length)throw Error('No target '+sel);await shot(name+'-before');await ev(`(()=>{const s=document.createElement('style');s.id='audit-mock';s.textContent=${JSON.stringify(css)};document.head.append(s)})()`);await turn();const after=await metrics(sel);await shot(name+'-after');if(probe)await probe(after);await ev(`document.querySelector('#audit-mock').remove()`);console.log(JSON.stringify({name,before,after}));}
 async function tap(x,y){await cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await turn();}
 for(const width of [390,1440]){
   const phone=width===390;
   await cmd('Emulation.setTouchEmulationEnabled',{enabled:phone,maxTouchPoints:1});
   await cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:phone});
   const {identifier}=await cmd('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('shellboy-studio.prefs',JSON.stringify({theme:'light',lang:'en'}))}catch{}`});
   await cmd('Page.navigate',{url:url+'?width='+width+'#/conversation/'+process.env.PARENT});
   await ready(`!!document.querySelector('textarea')&&document.body.innerText.includes('audit-model')`);
   await ev('document.fonts.ready.then(()=>true)',true);
   await pair(phone?'phone-conversation':'desktop-conversation',menu,phone?async ([r])=>{
     if(r.w!==44||r.h!==44||!r.hit44.every(Boolean))throw Error('Conversation menu lacks its target '+JSON.stringify(r));
     await tap(r.x+r.w-3,r.y+r.h-3);await ready(`document.querySelector(${JSON.stringify(menu)}).getAttribute('aria-expanded')==='true'`);await key('Escape');
   }:null);
   if(phone)await shot('phone-composer-unfocused');
   let focus=false;for(let i=0;i<40;i++){await key('Tab');if(await ev(`document.activeElement.matches(${JSON.stringify(composer)})`)){focus=true;break;}}
   if(!focus)throw Error('Composer not reached by Tab');
   await pair(phone?'phone-composer-focused':'desktop-composer-focused','.composer-root');
   if(!phone)break;
   await ev(`document.querySelector('button[aria-label="Open thread list"]').focus()`);await key('Enter');
   await ready(`!!document.querySelector('dialog[open] .children-chip > button')`);
   await pair('phone-threads-drawer',child,async ([r])=>{
     await tap(r.x+r.w/2,r.y-9);await ready(`document.querySelector(${JSON.stringify(child)}).getAttribute('aria-expanded')==='true'`);
   });
   await key('Escape');
   await ev(`location.hash=${JSON.stringify('#/branches/'+process.env.PARENT)};null`);
   await ready(`document.querySelectorAll('.check input[type=checkbox]').length===2`);
   await ev(`document.querySelector('.check').scrollIntoView({block:'center'})`);await turn();
   await pair('phone-branches-compare',compare,async ([r])=>{
     await tap(r.x+r.w-4,r.y+r.h-4);await ready(`document.querySelector(${JSON.stringify(compare)}).querySelector('input').checked`);
   });
   await cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier});
 }
} finally {await c.close();await app.close();}
