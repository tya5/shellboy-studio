import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) throw new Error('Usage: node capture.mjs OUTPUT_DIRECTORY');
mkdirSync(out, { recursive: true });
const base = process.env.MOCK_URL ?? 'http://127.0.0.1:4315/';
const targets = await (await fetch(`http://127.0.0.1:${process.env.CDP_PORT ?? '9397'}/json/list`)).json();
const socket = new WebSocket(targets.find(target => target.type === 'page' && target.url === 'about:blank').webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
let id = 0;
const pending = new Map();
socket.onmessage = ({ data }) => {
  const response = JSON.parse(data);
  pending.get(response.id)?.(response);
  pending.delete(response.id);
};
async function cdp(method, params = {}) {
  const request = ++id;
  const response = await new Promise(resolve => {
    pending.set(request, resolve);
    socket.send(JSON.stringify({ id: request, method, params }));
  });
  if (response.error) throw Error(JSON.stringify(response.error));
  return response.result;
}
async function run(fn, ...args) {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', {
    expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
  });
  if (exceptionDetails) throw Error(result.description ?? JSON.stringify(exceptionDetails));
  return result.value;
}
async function wait(fn, ...args) {
  for (let i = 0; i < 70; ++i) {
    if (await run(fn, ...args).catch(() => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(`Missing state: ${fn} ${args}\n${await run(() => document.body.innerText.slice(0, 800))}`);
}
try {
  for (const lang of ['en','ja']) for (const width of [1440,390]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390});
    await cdp('Emulation.setTouchEmulationEnabled',{enabled:width===390,maxTouchPoints:1});
    for (const view of ['apps','settings']) for (const option of ['before','sections']) {
      await cdp('Page.navigate',{url:`${base}?lang=${lang}&view=${view}&option=${option}`});
      await wait((view,option)=>location.search.includes(`view=${view}&option=${option}`) && (view==='apps' ? document.querySelector('.appframe:not(.off)')?.dataset.checklist==='false' : !!document.querySelector('.subview-main .page-header, .subview-main h2')),view,option);
      await run(async()=>{await document.fonts.ready;});
      const shot=async tag=>{const {data}=await cdp('Page.captureScreenshot',{format:'png',fromSurface:true});writeFileSync(join(out,`${lang}-${width}-${view}-${tag}.png`),Buffer.from(data,'base64'));};
      if (option==='before') { await shot('before'); continue; }
      const toggle='[data-section-collapse] > button';
      await wait(toggle=>!!document.querySelector(toggle),toggle);
      if (view==='apps') await wait(()=>!document.querySelector('.apptabs') && !document.querySelector('#thread-sidebar .mock-section-row'));
      if (width===1440) {
        await wait(toggle=>document.querySelector(toggle)?.getAttribute('aria-expanded')==='true',toggle);
        await shot('expanded');
        if (lang==='en' && view==='apps') {
          await run(()=>{
            const column=document.querySelector('.apps-section-layout > .subview-nav').getBoundingClientRect();
            const row=document.querySelector('.mock-section-row').getBoundingClientRect();
            const footer=column.bottom-30;
            const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
            svg.dataset.redline=''; svg.setAttribute('viewBox',`0 0 ${innerWidth} ${innerHeight}`);
            svg.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:100;pointer-events:none';
            const line=(x,y,z,w)=>`<line x1="${x}" y1="${y}" x2="${z}" y2="${w}" stroke="#b5201e" stroke-dasharray="4 3"/>`;
            const text=(x,y,value)=>`<text x="${x}" y="${y}" font-family="monospace" font-size="13" fill="#a21b1b" stroke="white" stroke-width="4" paint-order="stroke">${value}</text>`;
            svg.innerHTML=line(column.left,footer,column.right,footer)+text(column.left+8,footer-8,'size-section-nav')
            +line(column.right,column.top,column.right,footer)+text(column.right+8,column.top+70,'line divider; content fills remainder')
            +line(column.left,row.top,row.right,row.top)+text(column.right+8,row.top+10,'space-8 inline inset; space-4 row gap')
            +line(row.right,row.top,row.right,row.bottom)+text(column.right+8,row.bottom+12,'size-control row; size-touch on coarse pointer');
            document.body.append(svg);
          });
          await shot('redline');
          await run(()=>document.querySelector('[data-redline]').remove());
        }
        await run(toggle=>document.querySelector(toggle).click(),toggle);
        await wait(toggle=>document.querySelector(toggle)?.getAttribute('aria-expanded')==='false',toggle);
        await shot('collapsed');
        await run(toggle=>document.querySelector(toggle).click(),toggle);
      } else {
        await shot('collapsed');
        await run(toggle=>document.querySelector(toggle).click(),toggle);
        await wait(()=>!!document.querySelector('dialog[open] [data-section-sheet] .secnav-item'));
        await shot('expanded');
      }
      if (view==='apps') {
        await run(()=>{window.originalBoard=document.querySelector('.appframe:not(.off)'); document.querySelector('.secnav a[href*="calendar"]').click();});
        await wait(width=>document.querySelector('.appframe:not(.off)')?.src.includes('calendar') && (width===1440 || !document.querySelector('dialog[open]')),width);
        if(width===390) {
          await wait(toggle=>document.activeElement===document.querySelector(toggle),toggle);
          await run(toggle=>document.querySelector(toggle).click(),toggle);
        }
        await run(()=>document.querySelector('.secnav a[href$="/board"]').click());
        await wait(()=>document.querySelector('.appframe:not(.off)')===window.originalBoard);
      }
      console.log(lang,width,view,option);
    }
  }
} finally {socket.close();}
