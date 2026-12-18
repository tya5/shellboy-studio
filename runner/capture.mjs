// Run from a worktree's web directory: node <this file> <outDir> <chromeProfile>
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

import { launchChrome } from './chrome.mjs';
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve('package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')));
const [out, profile] = process.argv.slice(2);
await mkdir(out, { recursive: true }); await mkdir(profile, { recursive: true });
const source = readFileSync(join(here, 'fixture.tsx'), 'utf8');
const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: [{ find: 'react/jsx-dev-runtime', replacement: 'preact/jsx-dev-runtime' }] }, oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve('..'), here] } },
  plugins: [{ name: 'fx', enforce: 'pre', resolveId(id) { if (id === '/fxct.tsx') return resolve('fxct.tsx'); }, load(id) { if (id === resolve('fxct.tsx')) return source; },
    configureServer(s) { s.middlewares.use(async (req, res, next) => {
      if (!req.url.startsWith('/fxct?')) return next();
      res.setHeader('Content-Type', 'text/html');
      res.end(await s.transformIndexHtml(req.url, '<!doctype html><meta charset=utf-8><div id=app></div><script type=module src=/fxct.tsx></script>'));
    }); } }] });
const widths = (process.env.WIDTHS ?? '1280').split(',').map(Number);
let browser; const log = [];
try {
  await server.listen();
  browser = launchChrome('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', profile, e => { if (e.method === 'Runtime.exceptionThrown') console.error(JSON.stringify(e.params.exceptionDetails).slice(0, 700)); }, AbortSignal.timeout(300000));
  const { sessionId } = await browser.attachStartupPage();
  const call = (m, p = {}) => browser.call(m, p, sessionId);
  const ev = async x => { const r = await call('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails).slice(0, 700)); return r.result.value; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  await call('Page.enable'); await call('Runtime.enable');
  for (const width of widths) for (const scene of (process.env.SCENES ?? 'rows,detail').split(',')) {
    const height = width < 900 ? 1300 : 1000;
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: server.resolvedUrls.local[0] + `fxct?scene=${scene}&phase=${process.env.PHASE ?? 'before'}&mode=${process.env.MODE ?? 'console'}` }); await sleep(1200);
    let ready = false; for (let i = 0; i < 80 && !(ready = await ev('!!(globalThis.witness&&witness.ready())')); i++) await sleep(100);
    const setup = await ev('witness.setup()');
    await ev('document.fonts.ready.then(()=>1)'); await sleep(800);
    await sleep(300);
    const measure = await ev('witness.measure()');
    if (measure) console.log('MEASURE', scene, width, JSON.stringify(measure));
        const facts = await ev('witness.facts()');
    log.push({ width, ready, setup, facts }); console.log(width, ready, setup, JSON.stringify(facts));
    const s = await call('Page.captureScreenshot', { format: 'png' }); await writeFile(join(out, `${scene}-${width}.png`), Buffer.from(s.data, 'base64'));
  }
  await writeFile(join(out, 'capture-log.json'), JSON.stringify(log, null, 1));
} finally { if (browser) await browser.close(); await server.close(); }
