import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, cp, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const web = fileURLToPath(new URL('../', import.meta.url));
const repo = dirname(web.slice(0, -1));
const [first, second, output, ...extra] = process.argv.slice(2);
if (!first || !second || !output || extra.length) throw Error('Usage: npm run storybook:compare -- <before> <after> <new-output-directory>');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const commits = [first, second].map(ref => git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`));
const out = resolve(output);
if (out === repo || out.startsWith(repo + sep)) throw Error('Keep screenshot evidence outside the checkout.');
await mkdir(out);
const scratch = await mkdtemp(join(tmpdir(), 'studio-storybook-'));
process.env.PLAYWRIGHT_BROWSERS_PATH = join(web, 'node_modules/.cache/studio-storybook-browsers');
const { chromium } = await import('playwright');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('SHELLBOY_')));
const cli = join(web, 'node_modules/.bin/storybook');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
let browser;
async function build(commit, side) {
  const target = join(scratch, side);
  await mkdir(target);
  const archive = join(scratch, `${side}.tar`);
  execFileSync('git', ['-C', repo, 'archive', '-o', archive, commit, 'web']);
  execFileSync('tar', ['-xf', archive, '-C', target]);
  const source = join(target, 'web');
  // Both sides intentionally use the same catalogue and toolchain, including for pre-catalogue commits.
  for (const name of ['.storybook', 'storybook']) {
    await rm(join(source, name), { recursive: true, force: true });
    await cp(join(web, name), join(source, name), { recursive: true });
  }
  await cp(join(web, 'package.json'), join(source, 'package.json'));
  await symlink(join(web, 'node_modules'), join(source, 'node_modules'), 'dir');
  const dist = join(target, 'dist');
  execFileSync(process.execPath, [cli, 'build', '--disable-telemetry', '-o', dist], { cwd: source, env, stdio: 'inherit', timeout: 120_000 });
  return dist;
}
async function capture(dist, side) {
  const server = createServer(async (req, res) => {
    try {
      const file = resolve(dist, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      if (!file.startsWith(dist + sep)) throw Error('Outside the Storybook build');
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((done, fail) => server.listen(0, '127.0.0.1', done).once('error', fail));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const files = new Map();
  try {
    const { entries } = JSON.parse(await readFile(join(dist, 'index.json'), 'utf8'));
    const stories = Object.values(entries).filter(entry => entry.type === 'story').map(entry => entry.id).sort();
    if (!stories.length) throw Error('No stories indexed');
    await mkdir(join(out, side));
    for (const [size, width, height] of [['desktop', 1280, 900], ['phone', 390, 900]]) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: size === 'phone', hasTouch: size === 'phone', locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce', serviceWorkers: 'block' });
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        for (const theme of ['dark', 'light']) for (const id of stories) {
          const errors = [];
          const onError = error => errors.push(error.message);
          page.on('pageerror', onError);
          const response = await page.goto(`${origin}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story&globals=theme:${theme}`);
          if (!response?.ok()) throw Error(`Could not open ${id}`);
          await page.locator(`[data-catalogue-story="${id}"]`).waitFor({ state: 'visible' });
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const selection = await page.locator('.model-picker-list').evaluateAll(lists => lists.map(list => ({
            listWidth: list.getBoundingClientRect().width,
            selected: [...list.querySelectorAll('[aria-pressed=true]')].map(button => ({ label: button.textContent, width: button.getBoundingClientRect().width })),
          })));
          const key = `${id}-${size}-${theme}`;
          const file = join(out, side, `${key}.png`);
          await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', fullPage: true });
          page.off('pageerror', onError);
          if (errors.length) throw Error(`${id}: ${errors.join('; ')}`);
          files.set(key, { file, selection });
        }
      } finally { await context.close(); }
    }
  } finally { await new Promise(done => server.close(done)); }
  return files;
}
try {
  browser = await chromium.launch({ args: ['--disable-gpu', '--hide-scrollbars'] });
  const browserVersion = browser.version();
  const before = await capture(await build(commits[0], 'before'), 'before');
  const after = await capture(await build(commits[1], 'after'), 'after');
  const differences = [];
  for (const id of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const left = before.get(id), right = after.get(id);
    if (!left || !right) { differences.push({ id, status: left ? 'removed' : 'added' }); continue; }
    const a = PNG.sync.read(await readFile(left.file)), b = PNG.sync.read(await readFile(right.file));
    const dimensionsChanged = a.width !== b.width || a.height !== b.height;
    let changedPixels = dimensionsChanged ? null : 0;
    if (!dimensionsChanged && !a.data.equals(b.data)) {
      for (let i = 0; i < a.data.length; i += 4) if (a.data.readUInt32LE(i) !== b.data.readUInt32LE(i)) changedPixels++;
    }
    if (dimensionsChanged || changedPixels || JSON.stringify(left.selection) !== JSON.stringify(right.selection)) {
      differences.push({ id, changedPixels, beforeSize: [a.width, a.height], afterSize: [b.width, b.height], beforeSelection: left.selection, afterSelection: right.selection });
    }
  }
  const report = { before: commits[0], after: commits[1], environment: { platform: process.platform, arch: process.arch, node: process.version, chromium: browserVersion }, capturesPerSide: [before.size, after.size], differences };
  await writeFile(join(out, 'comparison.json'), JSON.stringify(report, null, 2) + '\n');
  for (const difference of differences) console.log(JSON.stringify(difference));
  console.log(`Compared ${before.size} before / ${after.size} after captures; ${differences.length} differences. ${join(out, 'comparison.json')}`);
} finally {
  try { await browser?.close(); } finally { await rm(scratch, { recursive: true, force: true }); }
}
