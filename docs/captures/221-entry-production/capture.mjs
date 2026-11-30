// Adapted from the Studio capture-uiux.mjs CDP harness: proxy the actual binary through an owned synthetic gateway.
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdir, mkdtemp, writeFile, rm, chmod, stat, copyFile} from 'node:fs/promises';
import {createServer, request} from 'node:http';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const work=await mkdtemp('/tmp/s221cap-'); await chmod(work,0o750);
const out=resolve('../../.local/claude/look-221-entry-production'); await mkdir(out,{recursive:true});
const socketPath=join(work,'gateway'); const routes=join(work,'routes'); const config=join(work,'config');
await writeFile(routes, JSON.stringify([{identity:'sam@example.test',backend:{uid:process.getuid(),socket:join(work,'offline')}},{identity:'taylor@example.test',backend:{uid:process.getuid(),socket:join(work,'backend')}}]));
await writeFile(config,JSON.stringify({listen_socket:socketPath,public_host:'studio.example.test',gateway_url:'https://gateway.example.test/',trusted_proxy:{uid:process.getuid(),identity_header:'x-team-identity'},owner_routes:routes}));
const binary=process.env.STUDIO_BIN;
const data=join(work,'data'), home=join(work,'home'), coreConfig=join(work,'owner.toml'), backendSocket=join(work,'backend');
const env={...process.env,HOME:home,XDG_CONFIG_HOME:join(home,'.config'),XDG_DATA_HOME:join(home,'.local/share')};
for(const key of Object.keys(env)) if(key.startsWith('SHELLBOY_')) delete env[key];
await mkdir(home); await writeFile(coreConfig,'');
const core=spawn(process.env.PINNED_CORE,['serve','--config',coreConfig,'--data-dir',data],{env,stdio:'inherit'});
const backend=spawn(binary,['--team-backend-socket',backendSocket,'--data-dir',data,'--config-dir',work,'--allow-host','studio.example.test'],{env,stdio:'inherit'});
const front=spawn(binary,['--team-config',config],{stdio:'inherit'});
function forwarded(req) {
 const url=new URL(req.url,'http://example.test');
 const state=url.searchParams.get('fixture') ?? (req.headers.cookie?.includes('fixture=setup')?'setup':null);
 const principal=({ 'not-ready':'alex@example.test', unreachable:'sam@example.test', setup:'taylor@example.test' })[state];
 const { 'x-team-identity':_, ...browser }=req.headers;
 return {...browser,host:'studio.example.test',...(browser.origin?{origin:'https://studio.example.test'}:{}),...(principal?{'x-team-identity':principal}:{})};
}
const gateway=createServer((req,res)=>{
 const upstream=request({socketPath,path:req.url,headers:forwarded(req)},response=>{
  const fixture=new URL(req.url,'http://example.test').searchParams.get('fixture');
  res.writeHead(response.statusCode,{...response.headers,...(fixture?{'set-cookie':`fixture=${fixture}; Path=/; HttpOnly; SameSite=Strict`}:{})});response.pipe(res);
 });
 upstream.on('error',e=>{res.writeHead(500);res.end(String(e))}); upstream.end();
});
gateway.on('upgrade',(req,socket,head)=>{
 const upstream=request({socketPath,path:req.url,headers:forwarded(req)});
 upstream.on('upgrade',(response,peer,rest)=>{
  socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n`+response.rawHeaders.reduce((acc,v,i)=>acc+v+(i%2?'\r\n':': '),'')+'\r\n');
  if(rest.length)socket.write(rest); if(head.length)peer.write(head);
  socket.on('error',()=>peer.destroy());peer.on('error',()=>socket.destroy());socket.pipe(peer);peer.pipe(socket);
 }); upstream.on('response',r=>{console.error('upgrade rejected',r.statusCode); r.resume(); socket.destroy()});upstream.on('error',()=>socket.destroy());upstream.end();
});
try {
 for(let i=0;;i++){try{await stat(socketPath); break}catch{if(i===100||front.exitCode!==null)throw Error('Studio front did not bind');await new Promise(r=>setTimeout(r,50));}}
 gateway.listen(0,'127.0.0.1'); await once(gateway,'listening'); const port=gateway.address().port;
const profile=await mkdtemp(join(tmpdir(),'studio-analytics-')); const dbg=19694; const chrome=spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--lang=en-US','--disable-gpu','--disable-extensions','--no-first-run','--use-mock-keychain','--password-store=basic','--user-data-dir='+profile,'--remote-debugging-port='+dbg,'--remote-allow-origins=*','about:blank'],{stdio:'ignore'});
try {
 let targets; for(let i=0;i<100;i++){try{targets=await(await fetch(`http://127.0.0.1:${dbg}/json`)).json();break}catch{await new Promise(r=>setTimeout(r,100))}}
 for(let i=0;;i++){
 const r=await fetch(`http://127.0.0.1:${port}/?fixture=setup`);const text=await r.text();
 if(r.ok && !text.includes('data-entry-state='))break;
 if(i===100||core.exitCode!==null||backend.exitCode!==null)throw Error(`owner setup backend did not connect: ${r.status} ${text.slice(0,350)}`);
 await new Promise(r=>setTimeout(r,100));
}
 const probe=await fetch(`http://127.0.0.1:${port}/?fixture=signed-out`);console.log(probe.status,(await probe.text()).slice(0,900));
 const ws=new WebSocket(targets.find(x=>x.type==='page').webSocketDebuggerUrl); await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j}); let n=0;const pending=new Map();ws.onmessage=({data})=>{const m=JSON.parse(data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}};
 const cmd=(method,params={})=>new Promise((resolve,reject)=>{const id=++n;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 await cmd('Page.enable'); await cmd('Runtime.enable');
 await cmd('Emulation.setLocaleOverride',{locale:'en_US'}); await cmd('Emulation.setUserAgentOverride',{userAgent:await evUA(),acceptLanguage:'en-US,en'});
 async function evUA(){return (await cmd('Runtime.evaluate',{expression:'navigator.userAgent',returnByValue:true})).result.value;}

 const ev=async expression=>(await cmd('Runtime.evaluate',{expression,returnByValue:true})).result?.value;
 const ready=async (expr)=>{const until=Date.now()+15000;while(Date.now()<until){const result=await ev(expr);if(result)return result;}console.error(await ev(`JSON.stringify({url:location.href,text:document.body?.innerText,html:document.body?.outerHTML?.slice(0,650),width:document.documentElement.scrollWidth,fonts:document.fonts.status})`));throw Error(expr);};
 for(const device of ['desktop','phone']) for(const theme of ['light','dark']) {
  const width=device==='phone'?390:1440, height=device==='phone'?844:900;
  await cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:device==='phone'});
  await cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});
  for(const [state, heading] of [['signed-out','Sign in at your team gateway'],['not-ready','Your owner is not ready'],['unreachable','Your owner is unreachable'],['setup','']]) {
   const url=`http://127.0.0.1:${port}/?fixture=${state}`;
   const themeId=theme==='dark'?'console':'light';
   const prefs=await cmd('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('shellboy-studio.prefs',${JSON.stringify(JSON.stringify({design:'console',theme:themeId,lang:'en'}))})}catch{}`});
   await cmd('Page.navigate',{url});
   await ready(`location.href.split('#')[0]===${JSON.stringify(url)} && document.fonts.status==='loaded' && (${heading?`document.querySelector('h1')?.textContent===${JSON.stringify(heading)}`:`document.querySelector('.setup h1')?.textContent==='Connect a model service' && location.hash==='#/setup' && document.body.innerText.includes('Import settings')`}) && document.documentElement.dataset.ds===${JSON.stringify(themeId)} && document.documentElement.scrollWidth===${width}`);
   await cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier:prefs.identifier});
   const file=`${state}-${device}-${theme}.png`;
   const shot=await cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await writeFile(join(out,file),Buffer.from(shot.data,'base64'));console.log(file,await ev(`JSON.stringify({title:document.querySelector('h1')?.textContent,theme:document.documentElement.dataset.ds,route:location.hash,pad: getComputedStyle(document.querySelector('.team-entry-content, .mon')).paddingInlineStart,nestedSections:document.querySelectorAll('.sect .sect').length, setupSections:document.querySelectorAll('.setup > .sect').length,iconActions:[...document.querySelectorAll('button.btn-icon')].filter(e=>e.getClientRects().length).map(e=>({label:e.getAttribute('aria-label'),ghost:e.classList.contains('btn-ghost')})),actions:[...document.querySelectorAll('.team-entry-content a,.team-entry-content button,.setup .nav-link')].map(e=>({text:e.textContent,height:e.getBoundingClientRect().height,bg:getComputedStyle(e).backgroundColor,link:e.getAttribute('href')}))})`));
  }
 }
 ws.close();
} finally {const done=once(chrome,'exit');chrome.kill('SIGTERM');await done;await rm(profile,{recursive:true,force:true,maxRetries:8});}

} finally {if(gateway.listening)await new Promise(r=>gateway.close(r));for(const child of [front,backend,core])if(child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGTERM');await done;}await rm(work,{recursive:true,force:true});}
