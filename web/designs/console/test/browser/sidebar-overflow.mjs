// Sidebar overflow witness (Studio #583). Manual, like theme-header.mjs: it starts its own loopback Vite server on a fixture owner and a
// disposable Chrome profile. From web/:  node designs/console/test/browser/sidebar-overflow.mjs CHROME PROFILE_DIR
// For every left-sidebar part kind (App, awaiting, thread-tools, thread-list with enough rows to scroll, remote-thread-list), in the
// App-first and App-trailing layouts, in both themes, at 390 with the thread drawer open and classic (non-overlay) scrollbars, no scroll
// container in the sidebar may scroll horizontally: scrollWidth <= clientWidth. The sidebar body must also scroll vertically, so the
// vertical scrollbar that narrows its content box is really present. No style is injected into the page.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';
import { releaseVersions } from '../../../../release-versions.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [chromeBin, profile] = process.argv.slice(2);
assert(chromeBin && profile, 'usage: node sidebar-overflow.mjs CHROME PROFILE_DIR');
mkdirSync(profile, { recursive: true });
const require = createRequire(resolve('package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')));
const tokens = ['console', 'light'].map(n => readFileSync(resolve(`designs/console/system/tokens/${n}.css`), 'utf8')).join('\n');
const uiCss = tokens + '\n' + readFileSync(resolve('../src/apps/ui.css'), 'utf8');
const apiJs = readFileSync(resolve('../src/apps/api.js'), 'utf8');
const appHtml = readFileSync(join(here, 'sidebar-overflow-app.html'), 'utf8');
const server = await createServer({ configFile: false, define: releaseVersions, optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: [{ find: 'react/jsx-dev-runtime', replacement: 'preact/jsx-dev-runtime' }] },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } }, server: { host: '127.0.0.1', port: 0, hmr: false, fs: { allow: [resolve('..')] } },
  plugins: [{ name: 'fixture', enforce: 'pre', resolveId(id) { if (id === '/sidebar-overflow-fixture.tsx') return join(here, 'sidebar-overflow.tsx'); },
    configureServer(s) { s.middlewares.use(async (req, res, next) => {
      const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
      if (req.url.startsWith('/_shellboy/ui.css')) return send('text/css', uiCss);
      if (req.url.startsWith('/_shellboy/api.js')) return send('text/javascript', apiJs);
      if (/^\/a\/[a-f0-9]{32}\/index\.html/.test(req.url)) return send('text/html', appHtml);
      if (!req.url.startsWith('/witness?')) return next();
      send('text/html', await s.transformIndexHtml(req.url, '<!doctype html><meta charset=utf-8><div id=app></div><script type=module src=/sidebar-overflow-fixture.tsx></script>'));
    }); } }] });
const watchdog = AbortSignal.timeout(240_000);
let browser;
const failures = [];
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
  for (const layout of ['first', 'trailing']) for (const mode of ['console', 'light']) {
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness?layout=${layout}&mode=${mode}` });
    for (let i = 0; i < 100 && !await evaluate('!!(globalThis.witness&&witness.ready())'); i++) await sleep(100);
    await evaluate('witness.setup()');
    await evaluate(`document.querySelector('button[aria-label="Open thread list"]')?.click()`);
    await sleep(900);
    await evaluate('document.fonts.ready.then(() => 1)');
    const found = await evaluate(`(() => {
      const side = document.querySelector('#thread-sidebar');
      const kinds = { 'App': side.querySelector('section.compact-app'), 'thread-tools': side.querySelector('.side-search'), 'thread-list': side.querySelector('section[data-level="1"][aria-label="This Studio"] .side-list'),
        'awaiting': [...side.querySelectorAll('*')].find(e => e.children.length === 0 && /^Awaiting you/.test(e.textContent.trim())) ?? null,
        'remote-thread-list': side.querySelector('section[data-level="1"][aria-label="enrolled.example"]') };
      const body = side.querySelector('.side-middle');
      const scrollers = [side, ...side.querySelectorAll('*')].filter(e => ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) || ['auto', 'scroll'].includes(getComputedStyle(e).overflowY));
      return { missing: Object.entries(kinds).filter(([, e]) => !e).map(([k]) => k),
        scrollbar: body.offsetWidth - body.clientWidth, verticalScroll: body.scrollHeight > body.clientHeight,
        horizontal: scrollers.filter(e => e.scrollWidth > e.clientWidth).map(e => ({ tag: e.tagName, cls: e.getAttribute('class'), scrollWidth: e.scrollWidth, clientWidth: e.clientWidth })) };
    })()`);
    const label = `${layout}/${mode}`;
    if (found.missing.length) failures.push(`${label}: part kinds not rendered: ${found.missing.join(', ')}`);
    if (!found.verticalScroll || found.scrollbar <= 0) failures.push(`${label}: the sidebar body must scroll vertically with a classic scrollbar (scrollbar width ${found.scrollbar})`);
    for (const overflow of found.horizontal) failures.push(`${label}: ${overflow.tag}.${overflow.cls} scrolls horizontally (scrollWidth ${overflow.scrollWidth} > clientWidth ${overflow.clientWidth})`);
    console.log(label, JSON.stringify(found));
  }
} finally { if (browser) await browser.close(); await server.close(); }
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('sidebar overflow witness: ok');
