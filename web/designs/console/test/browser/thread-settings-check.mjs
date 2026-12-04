import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runWitness } from './run-witness.mjs';

await runWitness(process.argv[2], async ({ origin, call, evaluate, until }) => {
 const mock = process.env.STUDIO80_MOCK;
 if (mock) {
  await call('Emulation.setDeviceMetricsOverride', {width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate', {url:new URL(`file://${mock}`).href});
  for (const [name,selector] of [['desktop','#desktop .frame:nth-child(2)'],['phone','#phone .frame']]) {
   const clip=await until('mock crop exists', ()=>evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return r?.height ? {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1} : undefined;})()`));
   const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});
   await writeFile(`${process.env.SHOTS}/mock-${name}.png`,Buffer.from(shot.data,'base64'));
  }
 }
 const base=`${origin}/designs/console/test/browser/thread-settings-fixture.html`;
 assert((await fetch(base)).ok, 'Vite serves the Thread Settings fixture');
 const pick = (selector,key) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>(el.getAttribute('aria-label') ?? el.textContent.trim())===window.fixtureTranslate?.(${JSON.stringify(key)}))`;
 const picker = pick('[role="dialog"]','model.change');
 const rename = pick('dialog[open] input','header.rename');
 const search = pick('[role="dialog"] input','model.search');
 const openSettings = async () => {
  const opener = "document.querySelector('.dock .model-picker-anchor button')";
  await until('model picker opener', ()=>evaluate(`!!(${opener})`));
  await evaluate(`(${opener}).click(); true`);
  const link = pick('.model-picker button','threadSettings.link');
  await until('Thread Settings link', ()=>evaluate(`!!(${link})`));
  await evaluate(`(${link}).click(); true`);
 };
 for (const width of [1280,390]) for (const theme of ['console','light']) {
  await call('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:`${base}?theme=${theme}`});
  await until('navigated to fixture', ()=>evaluate(`location.href === ${JSON.stringify(`${base}?theme=${theme}`)} && typeof window.fixtureTranslate === 'function'`));
  await openSettings();
  const facts=await until('revealed settings and layout', ()=>evaluate(`(() => {
    const p=document.querySelector('#panel-page-settings:not([hidden])');
    const target=p?.querySelector('[data-highlighted]');
    if (!target?.getBoundingClientRect().width) return;
    return {width:innerWidth,sheet:!!p.closest('dialog[open]'),
      title:target.dataset.settingId, overflow:document.documentElement.scrollWidth>innerWidth || p.scrollWidth>p.clientWidth+1,
      theme:p.closest('[data-ds]')?.getAttribute('data-ds'), read:p.querySelector('[data-setting-id="thread.max_tokens"]').textContent};
  })()`));
  assert.equal(facts.width,width); assert.equal(facts.sheet,width===390);
  assert.equal(facts.theme,theme); assert.equal(facts.title,'thread.connection'); assert.equal(facts.overflow,false); assert(facts.read.includes('8192') && facts.read.includes('このスレッドで設定'));
  if (process.env.SHOTS) {
   const shot=await call('Page.captureScreenshot',{format:'png'});
   await writeFile(join(process.env.SHOTS, `settings-${width}-${theme}.png`),Buffer.from(shot.data,'base64'));
  }
  for (const field of ['title','connection','model','effort']) {
   // Reopen the inspector through the existing picker link on both layouts.
   if (field !== 'title') await openSettings();
   const row = `document.querySelector('#panel-page-settings:not([hidden]) [data-setting-id="thread.${field}"]')`;
   await until('visible settings row', ()=>evaluate(`!!${row}?.getBoundingClientRect().width`));
   assert(await evaluate(`!${row}.querySelector('input,select')`));
   await evaluate(`${row}.querySelector('button').click(); true`);
   if (field === 'title') {
    await until('rename input focused', ()=>evaluate(`!!(${rename}) && document.activeElement === (${rename})`));
   } else {
    await until('picker search focused', ()=>evaluate(`!!(${picker}) && (${picker}).contains(${search}) && document.activeElement === (${search})`));
   }
   if (width === 390) assert(await evaluate("!document.querySelector('dialog[open] [data-setting-id]')"));
   await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
   await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
   await until('editor dismissed', ()=>evaluate(`!(${rename}) && !(${picker})`));
  }
  if (width === 390) await openSettings();
  await evaluate("document.querySelector('#panel-tab-info').click(); true");
  await until('token section rendered', ()=>evaluate("document.querySelector('#panel-page-info:not([hidden])')?.textContent.includes('トークン')"));
  await until('token table populated', ()=>evaluate("document.querySelector('#panel-page-info table')?.rows.length>1"));
  const analysis=await evaluate("document.querySelector('#panel-page-info').textContent");
  assert(analysis.includes('圧縮')&&!analysis.includes('gpt-6.2-sol')&&!analysis.includes('保存'));
  if (process.env.SHOTS) {
   const analytics=await call('Page.captureScreenshot',{format:'png'});
   await writeFile(join(process.env.SHOTS, `analytics-${width}-${theme}.png`),Buffer.from(analytics.data,'base64'));
  }
  await evaluate("(() => { const tab=document.querySelector('#panel-tab-settings'); tab.focus(); tab.click(); return true; })()");
  await until('Settings panel visible again', ()=>evaluate("!!document.querySelector('#panel-page-settings:not([hidden]) [data-setting-id]')"));
  assert(await evaluate("!document.querySelector('#panel-page-settings [data-highlighted]') && document.activeElement === document.querySelector('#panel-tab-settings')"));
  console.log(JSON.stringify({width,theme,facts}));
 }

});
