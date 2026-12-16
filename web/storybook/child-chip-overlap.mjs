// Run after capture: hover must not perturb the landing comparison frames.
export async function checkChildChipOverlap(page, expectedCoarse) {
  const chip = page.locator('.thread-item-disclosure .children-chip button').first();
  await chip.hover();
  try {
    const { problems, point, href } = await chip.evaluate((button, coarse) => {
      const slot = button.closest('.thread-item-disclosure');
      const link = slot?.nextElementSibling;
      const title = link?.querySelector('.thread-item-name');
      if (!slot || !link || !title) return { problems: ['Missing the separate disclosure or title slot'] };
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const track = slot.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(title);
      const text = range.getBoundingClientRect();
      const titleSlot = title.getBoundingClientRect();
      const point = { x: text.left + 2, y: (text.top + text.bottom) / 2 };
      const first = document.elementFromPoint(point.x, point.y);
      const result = [];
      if (matchMedia('(any-pointer:coarse)').matches !== coarse || !button.matches(':hover')) result.push('Wrong pointer or hover state');
      if (left < track.left || right > track.right) result.push('Disclosure hit and hover paint escape their inline track');
      if (left < Math.min(text.right, titleSlot.right) && right > text.left && top < text.bottom && bottom > text.top) result.push('Disclosure overlaps the visible title text');
      if (!link.contains(first)) result.push('The first title characters do not hit the title link');
      return { problems: result, point, href: link.href };
    }, expectedCoarse);
    if (problems.length || !href || !point) throw Error(`ChildrenChip overlap invariant: ${problems.join('; ')}`);
    await page.mouse.click(point.x, point.y);
    await page.waitForURL(href, { timeout: 3000 });
  } finally { await page.mouse.move(0, 0); }
}
