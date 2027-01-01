// App section-heading witness (Studio #577). Manual, like sidebar-overflow.mjs: it starts its own loopback Vite server on a fixture owner
// and a disposable Chrome profile. From web/:  node designs/console/test/browser/app-heading.mjs CHROME PROFILE_DIR OUT_DIR
// The App guide's example (src/apps/README.md), which heads its section with the documented `.sb-group-label`, sits last in the left sidebar. At 1280,
// in English and Japanese, Console and Light, the App's heading must compute the same type, weight, colour, case, letter spacing and left
// edge as Studio's own "Threads" heading, and a screenshot of the left sidebar is written to OUT_DIR. No style is injected into the page.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';
import { releaseVersions } from '../../../../release-versions.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [chromeBin, profile, out] = process.argv.slice(2);
assert(chromeBin && profile && out, 'usage: node app-heading.mjs CHROME PROFILE_DIR OUT_DIR');
mkdirSync(profile, { recursive: true }); mkdirSync(out, { recursive: true });
const require = createRequire(resolve('package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')));
const tokens = ['console', 'light'].map(n => readFileSync(resolve(`designs/console/system/tokens/${n}.css`), 'utf8')).join('\n');
const uiCss = tokens + '\n' + readFileSync(resolve('../src/apps/ui.css'), 'utf8');
const apiJs = readFileSync(resolve('../src/apps/api.js'), 'utf8');
// The App is the guide's own example, so the witness measures what an author gets by copying it (#767). Around it stands only what the
// example leaves out: the page's language and, as Studio adds to every App page (src/apps/host.rs), api.js. Japanese translates its text.
const example = [...readFileSync(resolve('../src/apps/README.md'), 'utf8').matchAll(/```html\r?\n([^]*?)```/g)].map(match => match[1]).find(html => html.includes('sb-group-label'));
assert(example, 'the App guide has a heading example');
const page = (lang, content) => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><script src="/_shellboy/api.js"></script>\n${content}</html>`;
const appHtml = page('en', example);
const japanese = page('ja', example.replace('Usage', '使用量').replace('Weekly', '週間').replace('5-hour', '5時間'));
const server = await createServer({ configFile: false, define: releaseVersions, optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: [{ find: 'react/jsx-dev-runtime', replacement: 'preact/jsx-dev-runtime' }] },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve('..')] } },
  plugins: [{ name: 'fixture', enforce: 'pre', resolveId(id) { if (id === '/app-heading-fixture.tsx') return join(here, 'app-heading.tsx'); },
    configureServer(s) { s.middlewares.use(async (req, res, next) => {
      const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
      if (req.url.startsWith('/_shellboy/ui.css')) return send('text/css', uiCss);
      if (req.url.startsWith('/_shellboy/api.js')) return send('text/javascript', apiJs);
      if (/^\/a\/[a-f0-9]{32}\/index\.html/.test(req.url)) return send('text/html', new URL(req.headers.referer ?? 'http://x/').searchParams.get('lang') === 'ja' ? japanese : appHtml);
      if (!req.url.startsWith('/witness?')) return next();
      send('text/html', await s.transformIndexHtml(req.url, '<!doctype html><meta charset=utf-8><div id=app></div><script type=module src=/app-heading-fixture.tsx></script>'));
    }); } }] });
const watchdog = AbortSignal.timeout(240_000);
let browser;
const failures = [];
const properties = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'textTransform', 'letterSpacing', 'marginBottom'];
try {
  await server.listen();
  browser = launchChrome(chromeBin, profile, event => { if (event.method === 'Runtime.exceptionThrown') console.error(JSON.stringify(event.params.exceptionDetails).slice(0, 500)); }, watchdog);
  const { sessionId } = await browser.attachStartupPage();
  const call = (method, params = {}) => browser.call(method, params, sessionId);
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails).slice(0, 500));
    return result.result.value;
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  await call('Page.enable'); await call('Runtime.enable');
  for (const lang of ['en', 'ja']) for (const mode of ['console', 'light']) {
    await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness?lang=${lang}&mode=${mode}` });
    for (let i = 0; i < 100 && !await evaluate('!!(globalThis.witness&&witness.ready())'); i++) await sleep(100);
    await evaluate('witness.setup()');
    await evaluate('document.fonts.ready.then(() => 1)');
    // Studio's own colours transition when the theme applies; read them once those transitions have ended.
    await evaluate('Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished)).then(() => 1)');
    await sleep(300);
    const label = `${lang}/${mode}`;
    const studio = await evaluate(`(() => { const h = document.querySelector('.sidehead .group-label'); if (!h) return null; const s = getComputedStyle(h); return { ...Object.fromEntries(${JSON.stringify(properties)}.map(p => [p, s[p]])), left: h.getBoundingClientRect().left }; })()`);
    // The sandboxed App frame has an opaque origin and runs out of process: attach to it as its own target.
    const target = (await browser.call('Target.getTargets', {})).targetInfos.find(info => info.type === 'iframe' && /\/a\/c{32}\/index\.html/.test(info.url));
    const frame = target && await browser.call('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    if (!studio || !frame) { failures.push(`${label}: Studio heading (${!!studio}) or App frame (${!!frame}) missing`); continue; }
    const read = async expression => {
      const result = await browser.call('Runtime.evaluate', { expression, returnByValue: true }, frame.sessionId);
      if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails).slice(0, 500));
      return result.result.value;
    };
    const app = await read(`(() => { const h = document.querySelector('.sb-group-label'); const s = getComputedStyle(h); return { ...Object.fromEntries(${JSON.stringify(properties)}.map(p => [p, s[p]])), left: h.getBoundingClientRect().left, top: h.getBoundingClientRect().top }; })()`);
    const frameLeft = await evaluate(`document.querySelector('iframe').getBoundingClientRect().left`);
    for (const p of properties) if (studio[p] !== app[p]) failures.push(`${label}: ${p}: Studio ${studio[p]} vs App ${app[p]}`);
    if (Math.abs(studio.left - (frameLeft + app.left)) > 0.5) failures.push(`${label}: left edge: Studio ${studio.left} vs App ${frameLeft + app.left}`);
    if (app.top !== 8) failures.push(`${label}: a first heading takes no space above (top ${app.top}, body padding 8)`);
    console.log(label, JSON.stringify({ studio, app }));
    const shot = await call('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1280, height: 1000, scale: 1 } });
    writeFileSync(join(out, `${lang}-${mode}-1280.png`), Buffer.from(shot.data, 'base64'));
  }
} finally { if (browser) await browser.close(); await server.close(); }
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('app heading witness: ok');
