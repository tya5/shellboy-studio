import { checkChildChipOverlap } from './child-chip-overlap.mjs';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { compareBoxes } from './geometry.mjs';

const catalogueRoot = dirname(fileURLToPath(import.meta.url));
const web = dirname(catalogueRoot);
const repo = dirname(web);
const [first, second, output, flag, fallback, ...extra] = process.argv.slice(2);
if (!first || !second || !output || extra.length || (flag !== undefined && (flag !== '--bootstrap' || !fallback))) {
  throw Error('Usage: npm run storybook:compare -- <before> <after> <new-output-directory> [--bootstrap <catalogue-commit>]');
}
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const resolveCommit = ref => git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
const commits = [first, second].map(resolveCommit);
const bootstrap = fallback && resolveCommit(fallback);
const hasCatalogue = commit => git('ls-tree', commit, '--', 'web/storybook/package.json') !== '';
const catalogues = commits.map(commit => {
  if (hasCatalogue(commit)) return commit;
  if (!bootstrap || !hasCatalogue(bootstrap)) throw Error(`${commit} has no catalogue; supply a catalogue commit with --bootstrap`);
  return bootstrap;
});
const out = resolve(output);
if (out === repo || out.startsWith(repo + sep)) throw Error('Keep screenshot evidence outside the checkout.');
await mkdir(out);
const scratch = await mkdtemp(join(tmpdir(), 'studio-storybook-'));
process.env.PLAYWRIGHT_BROWSERS_PATH = join(catalogueRoot, 'node_modules/.cache/studio-storybook-browsers');
const { chromium } = await import('playwright');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('SHELLBOY_')));
const cli = join(catalogueRoot, 'node_modules/.bin/storybook');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const deviceScaleFactor = 1;
let browser;
async function build(commit, catalogue, side) {
  const target = join(scratch, side);
  await mkdir(target);
  const archive = join(scratch, `${side}.tar`);
  execFileSync('git', ['-C', repo, 'archive', '-o', archive, commit, 'web']);
  execFileSync('tar', ['-xf', archive, '-C', target]);
  const source = join(target, 'web');
  if (catalogue !== commit) {
    execFileSync('git', ['-C', repo, 'archive', '-o', archive, catalogue, 'web/storybook']);
    execFileSync('tar', ['-xf', archive, '-C', target]);
  }
  await symlink(join(web, 'node_modules'), join(source, 'node_modules'), 'dir');
  const storybook = join(source, 'storybook');
  await symlink(join(catalogueRoot, 'node_modules'), join(storybook, 'node_modules'), 'dir');
  const dist = join(target, 'dist');
  execFileSync(process.execPath, [cli, 'build', '--disable-telemetry', '-o', dist], { cwd: storybook, env, stdio: 'inherit', timeout: 120_000 });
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
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor, isMobile: size === 'phone', hasTouch: size === 'phone', locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce', serviceWorkers: 'block' });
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
          const root = page.locator(`[data-catalogue-story="${id}"]`);
          await root.waitFor({ state: 'visible' });
          await root.locator('[data-catalogue-play="pending"]').waitFor({ state: 'detached' });
          const playFailure = await root.evaluate(el => el.querySelector('[data-catalogue-play]')?.getAttribute('data-catalogue-play'));
          if (playFailure) throw Error(`${id}: ${playFailure}`);
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const boxes = await root.evaluate((story, id) => {
            const selector = element => {
              if (element === story) return '[data-catalogue-story]';
              const tag = element.localName;
              const position = [...element.parentElement.children].filter(child => child.localName === tag).indexOf(element) + 1;
              const classes = [...element.classList].sort().map(name => `.${CSS.escape(name)}`).join('');
              const pressed = element.matches('[aria-pressed="true"]') ? '[aria-pressed="true"]' : '';
              return `${selector(element.parentElement)} > ${CSS.escape(tag)}${classes}${pressed}:nth-of-type(${position})`;
            };
            // Full-page capture cannot recover paint outside the page, or a clipped overlay.
            for (const dialog of document.querySelectorAll('[role="dialog"], dialog[open], :popover-open')) {
              const { left, top, right, bottom, width, height } = dialog.getBoundingClientRect();
              if (!width || !height || getComputedStyle(dialog).visibility === 'hidden') continue;
              const hit = document.elementFromPoint(left + width / 2, top + height / 2);
              if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight || !dialog.contains(hit)) {
                throw Error(`${id}: open surface is outside the capture viewport or obscured (${dialog.getAttribute('aria-label') ?? dialog.className})`);
              }
            }
            const boxes = {};
            const visit = (element, path) => {
              const { x, y, width, height } = element.getBoundingClientRect();
              const visible = width > 0 && height > 0 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
              boxes[path] = { selector: selector(element), x, y, width, height, visible };
              [...element.children].forEach((child, index) => visit(child, `${path}/${index}`));
            };
            visit(story, 'root');
            return boxes;
          }, id);
          const key = `${id}-${size}-${theme}`;
          const file = join(out, side, `${key}.png`);
          await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', fullPage: true });
          page.off('pageerror', onError);
          if (errors.length) throw Error(`${id}: ${errors.join('; ')}`);
          files.set(key, { file, boxes });
        }
      } finally { await context.close(); }
    }
    if (side === 'after') {
      for (const width of [1280, 390]) for (const coarse of [false, true]) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: coarse });
        try {
          await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
          const page = await context.newPage();
          await page.goto(`${origin}/iframe.html?id=console-threaditem--expanded&viewMode=story`);
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          await checkChildChipOverlap(page, coarse);
        } finally { await context.close(); }
      }
    }
  } finally { await new Promise(done => server.close(done)); }
  await writeFile(join(out, side, 'geometry.json'), JSON.stringify(Object.fromEntries([...files].map(([id, { boxes }]) => [id, boxes])), null, 2) + '\n');
  return files;
}
try {
  browser = await chromium.launch({ args: ['--disable-gpu', '--hide-scrollbars'] });
  const browserVersion = browser.version();
  const before = await capture(await build(commits[0], catalogues[0], 'before'), 'before');
  const after = await capture(await build(commits[1], catalogues[1], 'after'), 'after');
  const differences = [];
  for (const id of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const left = before.get(id), right = after.get(id);
    if (!left || !right) { differences.push({ id, status: left ? 'removed' : 'added', blocking: true }); continue; }
    const a = PNG.sync.read(await readFile(left.file)), b = PNG.sync.read(await readFile(right.file));
    const dimensionsChanged = a.width !== b.width || a.height !== b.height;
    let changedPixels = dimensionsChanged ? null : 0;
    if (!dimensionsChanged && !a.data.equals(b.data)) {
      for (let i = 0; i < a.data.length; i += 4) if (a.data.readUInt32LE(i) !== b.data.readUInt32LE(i)) changedPixels++;
    }
    const geometry = compareBoxes(left.boxes, right.boxes);
    const blocking = dimensionsChanged || changedPixels > 0;
    if (blocking || geometry.length) {
      differences.push({ id, changedPixels, beforeSize: [a.width, a.height], afterSize: [b.width, b.height], blocking, geometry });
    }
  }
  const blockingCaptureIds = differences.filter(entry => entry.blocking).map(entry => entry.id);
  const report = { before: commits[0], after: commits[1], catalogues, environment: { platform: process.platform, arch: process.arch, node: process.version, chromium: browserVersion, deviceScaleFactor }, capturesPerSide: [before.size, after.size], blockingCaptureIds, differences };
  await writeFile(join(out, 'comparison.json'), JSON.stringify(report, null, 2) + '\n');
  for (const difference of differences) console.log(JSON.stringify(difference));
  console.log(`Compared ${before.size} before / ${after.size} after captures; ${differences.length} differences (${blockingCaptureIds.length} blocking). ${join(out, 'comparison.json')}`);
} finally {
  try { await browser?.close(); } finally { await rm(scratch, { recursive: true, force: true }); }
}
