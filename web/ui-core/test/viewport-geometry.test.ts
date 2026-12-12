import { expect, it } from 'vitest';
import { ViewportGeometry } from '../src/viewport-geometry';

it('keeps unmeasured row estimates independent and transfers measured heights by key', () => {
  const g = new ViewportGeometry(['a', 'b', 'c'], 44);
  expect(g.offset(3)).toBe(132);
  expect(g.measure('outside', 200)).toBe(false);
  expect(g.measure('b', 80)).toBe(true);
  expect(g.offset(3)).toBe(168);
  expect(g.measure('a', 40)).toBe(true);
  expect(g.offset(2)).toBe(120);
  expect(g.offset(3)).toBe(164);
  expect(g.measure('a', 40)).toBe(false);
  const next = new ViewportGeometry(['b', 'c'], 44, g);
  expect(next.offset(2)).toBe(124);
});
