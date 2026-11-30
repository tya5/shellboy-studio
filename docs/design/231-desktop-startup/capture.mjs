// Adapted from .local/claude/capture-uiux.mjs: isolated Chrome + loopback + CDP.
import { launchChrome } from '../../../tools/chrome-pipe.mjs';
import { cases } from './fixtures.mjs';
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
const chrome = launchChrome(process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', profile);
try {
  const wait = async fn => { for (let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,50));} throw Error('Timed out waiting for the fixture'); };
  const {targetId} = await chrome.call('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await chrome.call('Target.attachToTarget', {targetId, flatten: true});
  const cmd = (method, params = {}) => chrome.call(method, params, sessionId);
  const ev=async expression=>(await cmd('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
  await cmd('Page.enable'); await cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  let count=0;
  for(const os of ['windows','macos']) for(const [name, [surface]] of Object.entries(cases)){
    const manual = surface === 'Local file';
    const path = surface === 'Studio tab' ? `http://127.0.0.1:${server.address().port}/mock.html` : html.href;
    const url = new URL(path);
    url.searchParams.set('os',os);
    url.searchParams.set('case',name);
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

    }
    if(manual) {
      if(!await ev(`!document.getElementById('retry') && document.getElementById('next').textContent.trim() && document.getElementById('copy').getClientRects().length`)) throw Error('Manual recovery must show instructions and Copy details, without Retry');
    } else {
      if(!await ev(`const retry = document.getElementById('retry'); retry.getClientRects().length && !retry.disabled`)) throw Error('Retry unavailable');
    }
  }
  console.log(JSON.stringify({count,width:1440,height:900,theme:'light'}));
} finally {
  try {
    const {outcome} = await chrome.close();
    if (typeof outcome === 'string' && outcome.includes('exit not observed')) throw Error(outcome);
    await rm(profile,{recursive:true,force:true});
  } finally {
    await new Promise(r=>server.close(r));
  }
}
