export function compareBoxes(left, right) {
  const geometry = [];
  for (const path of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    const before = left[path] ?? null, after = right[path] ?? null;
    const coordinates = ['x', 'y', 'width', 'height'];
    const changed = !before || !after || coordinates.some(key => before[key] !== after[key]);
    if (!changed && before.visible === after.visible && before.selector === after.selector) continue;
    geometry.push({ path, selector: after?.selector ?? before.selector, before, after });
  }
  return geometry;
}
