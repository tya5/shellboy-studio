import { launchChrome } from '../../../tools/chrome-pipe.mjs';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const shots = new URL('./shots/', import.meta.url);
await mkdir(shots, { recursive: true });
const mainRoot = process.env.STUDIO259_MAIN_ROOT;
if (!mainRoot) throw new Error('Set STUDIO259_MAIN_ROOT to the named detached-main cut');
const roots = [resolve(mainRoot), fileURLToPath(new URL('../../../web/', import.meta.url))];
const entries = roots.map(root => ({
  ts: join(root, 'app/259-thread-children-preview.tsx'),
  html: join(root, 'app/259-thread-children-preview.html'),
}));
const mainFixture = join(resolve(mainRoot), 'designs/console/test/fixtures/259-thread-children-preview.tsx');
const candidateFixture = fileURLToPath(new URL('../../../web/designs/console/test/fixtures/259-thread-children-preview.tsx', import.meta.url));
const saved = new Map();
const save = async path => {
  if (saved.has(path)) return;
  try { saved.set(path, await readFile(path)); } catch { saved.set(path, null); }
};
const restore = async () => {
  for (const [path, contents] of saved) {
    if (contents === null) await rm(path, { force: true });
    else await writeFile(path, contents);
  }
};
let profile;
let chrome;
try {
  for (const entry of entries) { await save(entry.ts); await save(entry.html); }
  await save(mainFixture);
  await copyFile(candidateFixture, mainFixture);
  for (const entry of entries) {
    await writeFile(entry.ts, 'import "../designs/console/test/fixtures/259-thread-children-preview";\n');
    try { await access(entry.html); } catch {
      await writeFile(entry.html, '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Studio #259 preview</title></head><body><div id="root"></div><script type="module" src="./259-thread-children-preview.tsx"></script></body></html>');
      saved.set(entry.html, null);
    }
  }
  profile = await mkdtemp(join(tmpdir(), 'studio259-paired-app-'));
  chrome = launchChrome(process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', profile);
  const { sessionId } = await chrome.attachStartupPage();
  const cmd = (method, params = {}) => chrome.call(method, params, sessionId);
  const evaluate = async expression => (await cmd('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  await cmd('Page.enable');
  let count = 0;
  for (const state of ['collapsed', 'loading', 'more', 'after', 'bands', 'leaf']) {
    for (const version of ['main', 'current']) {
      for (const theme of ['light', 'dark']) {
        for (const [device, width, height, mobile] of [['desktop', 1440, 900, false], ['phone', 390, 844, true]]) {
          await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
          const port = version === 'main' ? 5184 : 5183;
          const url = `http://127.0.0.1:${port}/259-thread-children-preview.html?state=${state}&version=${version}&theme=${theme}`;
          await cmd('Page.navigate', { url });
          const stateJson = JSON.stringify(state), versionJson = JSON.stringify(version), themeJson = JSON.stringify(theme);
          const expression = `(()=>{const root=document.documentElement;const marker=root.dataset.previewReady===${stateJson}&&root.dataset.previewVersion===${versionJson}&&root.dataset.previewTheme===${themeJson};if(!marker)return false;if(${stateJson}==='loading'&&${versionJson}==='current'){return ['All','Pinned'].every(name=>{const group=[...document.querySelectorAll('.tgroup')].find(node=>node.getAttribute('aria-label')===name);const tree=group?.querySelector('[role=tree]');const footer=tree?.querySelector('button[id^="thread-tree-more-"]');const id=name==='All'?'all-parent':'pin-parent';const parent=group?.querySelector('a[href="#/conversation/'+id+'"]');return !!footer&&footer.textContent.includes('Loading')&&parent?.closest('[role=group]')?.getAttribute('aria-busy')==='true'&&parent.getAttribute('aria-expanded')==='true'})}return true})()`;
          let ready = false;
          for (let i = 0; i < 1000; i++) { ready = await evaluate(expression); if (ready) break; await new Promise(resolve => setTimeout(resolve, 20)); }
          if (!ready) {
            const diagnostic = await evaluate('JSON.stringify({title:document.title,ready:document.documentElement.dataset.previewReady,version:document.documentElement.dataset.previewVersion,theme:document.documentElement.dataset.previewTheme,error:window.__previewError??null,body:document.body.innerText.slice(0,400)})');
            throw new Error(`Preview did not render ${state}/${version}/${device}/${theme}: ${diagnostic}`);
          }
          if (state === 'loading' && version === 'current') {
            const data = await evaluate(`JSON.stringify(['All','Pinned'].map(name=>{const group=[...document.querySelectorAll('.tgroup')].find(node=>node.getAttribute('aria-label')===name);const tree=group?.querySelector('[role=tree]');const footer=tree?.querySelector('button[id^="thread-tree-more-"]');const id=name==='All'?'all-parent':'pin-parent';const parent=group?.querySelector('a[href="#/conversation/'+id+'"]');return{band:name,row:!!footer&&footer.textContent.includes('Loading'),expanded:parent?.getAttribute('aria-expanded'),busy:parent?.closest('[role=group]')?.getAttribute('aria-busy')}}))`);
            const checks = JSON.parse(data);
            if (checks.some(check => !check.row || check.expanded !== 'true' || check.busy !== 'true')) throw new Error(`Branch Loading rows absent: ${state}/${version}/${device}/${theme}: ${data}`);
          }
          if (state === 'bands' && version === 'current') {
            const data = await evaluate(`JSON.stringify(['Pinned','Archived'].map(name=>{const group=[...document.querySelectorAll('.tgroup')].find(node=>node.getAttribute('aria-label')===name);const id=name==='Pinned'?'pin-parent':'archive-parent';const parent=group?.querySelector('a[href="#/conversation/'+id+'"]');return{band:name,expanded:parent?.getAttribute('aria-expanded'),child:!!group?.querySelector('a[href="#/conversation/'+id+'-child-0"]'),footer:!!group?.querySelector('button[id^="thread-tree-more-"]')}}))`);
            const checks = JSON.parse(data);
            if (checks.some(check => check.expanded !== 'true' || !check.child || !check.footer)) throw new Error(`Independent Pins/Archive pages absent: ${data}`);
          }
          if (state === 'collapsed' && theme === 'light' && !mobile) {
            for (const kind of ['count', 'child']) {
              const rect = await evaluate(`(()=>{const group=document.querySelector('.tgroup[aria-label="All"]');const el=${JSON.stringify(kind)}==='count'?group?.querySelector('.tgroup-count'):group?.querySelector('a[href="#/conversation/all-parent"]')?.closest('[data-thread-row]')?.querySelector('.children-chip');if(!el)return null;const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`);
              if (!rect?.width || !rect.height) throw new Error(`Missing ${kind} crop source for ${version}`);
              const margin = kind === 'count' ? 10 : 24;
              const clip = { x: Math.max(0, rect.x - margin), y: Math.max(0, rect.y - margin), width: rect.width + margin * 2, height: rect.height + margin * 2, scale: 1 };
              const crop = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip });
              await writeFile(new URL(`${kind}-${version}.png`, shots), Buffer.from(crop.data, 'base64'));
            }
          }
          const screenshot = await cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          await writeFile(new URL(`${state}-${version}-${device}-${theme}.png`, shots), Buffer.from(screenshot.data, 'base64'));
          count++;
        }
      }
    }
  }
  console.log(`Captured ${count} paired states from named main/current cuts with a shared disposable fixture.`);
} finally {
  try { await chrome?.close(); }
  finally { await restore(); if (profile) await rm(profile, { recursive: true, force: true }); }
}
