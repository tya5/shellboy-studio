import { chromium } from 'playwright';

const origin = new URL(process.argv[2]);
if (!['127.0.0.1', 'localhost'].includes(origin.hostname)) throw Error('Use a local sterile Storybook URL');
const story = new URL('/iframe.html?id=console-threaditem--expanded&viewMode=story', origin);
const browser = await chromium.launch();
try {
  for (const width of [1280, 390]) for (const coarse of [false, true]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: coarse });
    try {
      await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
      const page = await context.newPage();
      await page.goto(story.href);
      const title = page.locator('#parent');
      const chip = page.getByRole('button', { name: 'Child Threads', exact: true });
      await chip.waitFor();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await chip.hover();
      const { point, href } = await title.evaluate((link, expectedCoarse) => {
        const row = link.closest('.thread-item-root');
        const slot = row?.querySelector('.thread-item-disclosure');
        const chip = slot?.querySelector('button');
        const name = link.querySelector('.thread-item-name');
        if (!slot || !chip || !name || !(link instanceof HTMLAnchorElement)) throw Error('Missing disclosure or title slot');
        const hit = chip.getBoundingClientRect();
        const track = slot.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(name);
        const text = range.getBoundingClientRect();
        const point = { x: text.left + 2, y: (text.top + text.bottom) / 2 };
        if (matchMedia('(any-pointer:coarse)').matches !== expectedCoarse || !chip.matches(':hover')) throw Error('Wrong pointer or hover state');
        if (hit.left < track.left || hit.right > track.right || hit.top < track.top || hit.bottom > track.bottom) throw Error('Disclosure hit and hover paint escape the track');
        if (expectedCoarse && (hit.width !== 24 || hit.height !== 44)) throw Error('Coarse disclosure must be 24 x 44 CSS px');
        if (hit.left < Math.min(text.right, name.getBoundingClientRect().right) && hit.right > text.left && hit.top < text.bottom && hit.bottom > text.top) throw Error('Disclosure overlaps visible title text');
        if (!link.contains(document.elementFromPoint(point.x, point.y))) throw Error('Title first letter does not hit the title link');
        return { point, href: link.href };
      }, coarse);
      await page.keyboard.press('Tab');
      await chip.focus();
      await chip.evaluate(button => {
        const { outlineWidth, outlineOffset, outlineStyle } = getComputedStyle(button);
        if (!button.matches(':focus-visible') || outlineStyle === 'none' || parseFloat(outlineWidth) <= 0 || parseFloat(outlineOffset) + parseFloat(outlineWidth) > 0) {
          throw Error('The disclosure needs a visible outline entirely inside its footprint');
        }
      });
      await page.mouse.click(point.x, point.y);
      await page.waitForURL(href, { timeout: 3000 });
      console.log(`${width}px ${coarse ? 'coarse' : 'fine'}: contained hit, hover and focus; first-letter navigation passed`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
