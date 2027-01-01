// Sidebar levels witness (Studio #654, form A). Manual, like sidebar-overflow.mjs, on the same fixture: this Studio and an enrolled Studio
// that reads trees, each with a parent opened to its children, and Needs you opened. From web/:
//   node designs/console/test/browser/sidebar-levels.mjs CHROME PROFILE_DIR
// At 1280 and at 390 (drawer open), with the enrolled Studio reachable and unreachable, it measures the drawn page: every level's name
// starts at one x; root titles (Pinned/All/Archived rows and Needs you rows of both Studios) at one x, child titles at one x; every
// chevron ends at one x and every count ends at one x; the enrolled Studio's state mark is centred on the rows' status column; the Needs-you
// total is drawn and is the same reachable and unreachable.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { launchChrome } from '../../../../../tools/chrome-pipe.mjs';
import { releaseVersions } from '../../../../release-versions.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [chromeBin, profile] = process.argv.slice(2);
assert(chromeBin && profile, 'usage: node sidebar-levels.mjs CHROME PROFILE_DIR');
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
  const until = async (expression, what) => {
    for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return; await sleep(100); }
    throw Error(`timed out waiting for ${what}`);
  };
  await call('Page.enable'); await call('Runtime.enable');
  const needs = new Map();
  for (const width of [1280, 390]) for (const down of [false, true]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: width > 900 ? 900 : 844, deviceScaleFactor: 1, mobile: false });
    await call('Page.navigate', { url: `${server.resolvedUrls.local[0]}witness?layout=trailing&mode=light` });
    await until('!!(globalThis.witness&&witness.ready())', 'the page');
    await evaluate('witness.setup()');
    if (width < 900) await evaluate(`document.querySelector('button[aria-label="Open thread list"]')?.click()`);
    const side = `document.querySelector('#thread-sidebar')`;
    const toggle = name => `${side}.querySelector('section[data-level="1"][aria-label="${name}"] > header > button')`;
    await until(`!!${toggle('enrolled.example')}`, 'the enrolled level');
    await evaluate(`${toggle('enrolled.example')}.click(); ${toggle('Awaiting you')}.click()`);
    const chip = name => `${side}.querySelector('section[data-level="1"][aria-label="${name}"] section[data-level="2"][aria-label="All"] [role=treeitem] .thread-item-disclosure button[aria-expanded="false"]')`;
    for (const name of ['This Studio', 'enrolled.example']) {
      await until(`!!${chip(name)}`, `a parent in ${name}`);
      await evaluate(`${chip(name)}.click()`);
    }
    await until(`${side}.querySelectorAll('[role=treeitem][aria-level="2"]').length >= 4`, 'both parents\' children');
    if (down) await evaluate('witness.down()');
    if (down) await until(`!!${side}.querySelector('header .owner-state [role=img]')`, 'the enrolled state mark');
    await evaluate('document.fonts.ready.then(() => 1)');
    const found = await evaluate(`(() => {
      const side = ${side}, rect = e => e.getBoundingClientRect();
      const heads = [...side.querySelectorAll('.tgroup[data-level] > header')];
      const rows = [...side.querySelectorAll('.thread-tree-item[aria-level]')];
      const status = rows.map(row => rect(row.querySelector(':scope > .thread-item-root .tree-link > :is(.st, .thread-item-status-placeholder)')));
      const mark = side.querySelector('header .owner-state [role=img]');
      return {
        names: heads.map(head => [head.closest('section').getAttribute('aria-label'), rect(head.querySelector('.tgroup-name')).left]),
        chevrons: heads.map(head => rect(head.querySelector('.tgroup-chevron')).right),
        counts: heads.map(head => head.querySelector('.tgroup-count > span[title]')).filter(Boolean).map(count => rect(count).right),
        roots: rows.filter(row => row.getAttribute('aria-level') === '1').map(row => rect(row.querySelector(':scope > .thread-item-root .thread-item-name')).left),
        children: rows.filter(row => row.getAttribute('aria-level') === '2').map(row => rect(row.querySelector(':scope > .thread-item-root .thread-item-name')).left),
        status: status.map(box => (box.left + box.right) / 2),
        mark: mark ? (rect(mark.parentElement).left + rect(mark.parentElement).right) / 2 : null,
        needs: side.querySelector('section[data-level="1"][aria-label="Awaiting you"] > header .tgroup-count')?.textContent.trim() || null,
      };
    })()`);
    const label = `${width}${down ? '/unreachable' : ''}`;
    const one = (what, values) => {
      const xs = values.map(value => Array.isArray(value) ? value[1] : value);
      if (!xs.length) failures.push(`${label}: no ${what} drawn`);
      else if (Math.max(...xs) - Math.min(...xs) > 0.5) failures.push(`${label}: ${what} differ: ${JSON.stringify(values)}`);
      return xs[0];
    };
    one('level names', found.names); one('root titles', found.roots); one('child titles', found.children);
    one('chevron ends', found.chevrons); one('count ends', found.counts);
    const column = one('row status centres', found.status);
    if (down && (found.mark === null || Math.abs(found.mark - column) > 0.5)) failures.push(`${label}: state mark centre ${found.mark} is not the status column ${column}`);
    // The Needs-you total is the sum of the accepted rows, which stay over an outage; it neither appears nor goes with reachability.
    if (!down) needs.set(width, found.needs);
    if (found.needs === null || found.needs !== needs.get(width)) failures.push(`${label}: Needs-you total ${found.needs}, reachable ${needs.get(width)}`);
    console.log(label, JSON.stringify(found));
  }
} finally { if (browser) await browser.close(); await server.close(); }
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('sidebar levels witness: ok');
