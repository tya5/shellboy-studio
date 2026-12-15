export function compareBoxes(left, right, deviceScaleFactor) {
  const geometry = [];
  for (const path of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    const before = left[path] ?? null, after = right[path] ?? null;
    const coordinates = ['x', 'y', 'width', 'height'];
    const changed = !before || !after || coordinates.some(key => before[key] !== after[key]);
    if (!changed && before.visible === after.visible && before.selector === after.selector) continue;
    const renderedBefore = before?.visible ?? false, renderedAfter = after?.visible ?? false;
    const gates = renderedBefore && renderedAfter
      ? coordinates.some(key => Math.abs(before[key] - after[key]) * deviceScaleFactor >= 1)
      : renderedBefore !== renderedAfter;
    geometry.push({ path, selector: after?.selector ?? before.selector, before, after, gates });
  }
  return geometry;
}
