const { resolve } = require('node:path');
const { createRequire } = require('node:module');
const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_ROOT ?? '.', 'package.json'))('playwright-core');
const assets = 'https://code.visualstudio.com/assets/docs/';
const cursor = 'https://ptht05hbb1ssoooe.public.blob.vercel-storage.com/assets/changelog/';
const captures = [
  ['github-pr', 'https://github.com/vitejs/vite/pull/24392', '#partial-discussion-sidebar'],
  ['github-actions', 'https://github.com/vitejs/vite/actions/runs/48920130664', 'nav[aria-label="Workflow run"]'],
  ['linear-inbox', 'https://webassets.linear.app/images/ornj730p/production/b442b340278740de70919c868dce1afca4335fe7-3600x2080.png?w=1150'],
  ['vscode-explorer', assets + 'editing/userinterface/hero.png'],
  ['vscode-scm', assets + 'sourcecontrol/overview/overview.png'],
  ['vscode-debug', assets + 'debugtest/debugging/debug-session.png'],
  ['vscode-testing', assets + 'debugtest/testing/test-explorer-view.png'],
  ['vscode-problems', assets + 'debugtest/tasks/eslint-problem.png'],
  ['vscode-output', assets + 'sourcecontrol/troubleshooting/git-output.png'],
  ['jetbrains', 'https://resources.jetbrains.com/help/img/idea/2026.3/ij_tool_windows_new_dark.png'],
  ['xcode', 'https://developer.apple.com/tutorials/images/com.apple.SwiftUI/010203~dark@2x.png'],
  ['zed', 'https://zed.dev/img/agentic/posters/review-poster.webp'],
  ['cursor-agent', cursor + 'changelog-2-0-0.png'],
  ['cursor-changes', cursor + 'changelog-2-0-3.mp4', 'video'],
];
(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const [name, url, selector] of captures) {
      if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) continue;
      const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, colorScheme: 'dark', reducedMotion: 'reduce' });
      try {
        const response = await page.goto(url, { waitUntil: 'load', timeout: 20000 });
        if (!response?.ok()) throw Error(`${name}: HTTP ${response?.status()}`);
        let region = page.locator(selector ?? 'img').first();
        if (name === 'github-pr') region = region.locator('.discussion-sidebar-item').nth(0).locator('..');
        if (!selector) await region.evaluate(img => img.decode());
        if (name === 'cursor-changes') await region.evaluate(async video => {
          video.pause();
          if (video.readyState < 1) await new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }));
          await new Promise(resolve => { video.addEventListener('seeked', resolve, { once: true }); video.currentTime = 6; });
        });
        const path = resolve(__dirname, `references/${name}.png`);
        if (name === 'github-pr') {
          await region.scrollIntoViewIfNeeded();
          const box = await region.boundingBox();
          if (!box || !(await region.innerText()).toLowerCase().includes('reviewers')) throw Error('PR sidebar missing');
          await page.screenshot({ path, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(330, box.height) } });
        } else {
          if (name === 'github-actions') await region.getByText(/Build.Test|Get changed files/).first().waitFor({ timeout: 12000 });
          await region.screenshot({ path, timeout: 10000 });
        }
        console.log(name, url);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
