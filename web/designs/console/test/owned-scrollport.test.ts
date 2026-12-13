// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { ownedScrollport } from '../system/owned-scrollport';

it('reveals an owned row without scrolling an outer viewport or a foreign root', () => {
  const outer = document.createElement('div');
  outer.innerHTML = '<div class="subview-main"><button>Owned row</button></div><button>Foreign row</button>';
  const pane = outer.firstElementChild as HTMLElement;
  const row = pane.firstElementChild as HTMLElement;
  Object.defineProperty(pane, 'clientHeight', { value: 100 });
  pane.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  row.getBoundingClientRect = () => new DOMRect(0, 130 - pane.scrollTop, 100, 20);
  const port = ownedScrollport('subview', pane)!;
  port.reveal(outer.lastElementChild);
  expect(pane.scrollTop).toBe(0);
  port.reveal(row);
  expect(row.getBoundingClientRect().bottom).toBe(100);
  expect(outer.scrollTop).toBe(0);
  expect(ownedScrollport('picker', pane)).toBeUndefined();
});
