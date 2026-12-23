const roots = {
  branches: '.branches-main',
  subview: '.subview-main, .subview',
  inspector: '#panel-page-thread',
  picker: '[data-picker-table-scroll]',
  models: '[data-model-list-scroll]',
};

/** Bind local operations to an independent, mounted scroll root. */
export function ownedScrollport(owner: keyof typeof roots, root: HTMLElement | null | undefined) {
  if (!root?.matches(roots[owner]) || root.closest('.scroll-frame > .scroll')) return;
  const write = (top: number) => writeOwnedScrollPosition(root, top);
  return {
    get top() { return root.scrollTop; },
    setTop: write,
    reveal(node: Element | null | undefined, inset = 0) {
      if (!node || !root.contains(node) || node.closest('.scroll-frame > .scroll')) return;
      const position = node.getBoundingClientRect();
      const start = root.getBoundingClientRect().top + root.clientTop;
      const above = position.top - (start + inset);
      const below = position.bottom - (start + root.clientHeight);
      const delta = above < 0 && below > 0 ? 0 : above < 0 ? Math.max(above, below) : below > 0 ? Math.min(above, below) : 0;
      if (delta) write(root.scrollTop + delta);
    },
  };
}

function writeOwnedScrollPosition(root: HTMLElement, top: number) {
  root.scrollTop = top;
}

/** The desktop pane owns its scroll; at phone width the enclosing SubView owns it. */
export function subviewScrollport(pane: HTMLElement | null | undefined) {
  if (!pane?.matches('.subview-main')) return;
  return ownedScrollport('subview', getComputedStyle(pane).overflowY === 'auto' ? pane : pane.closest<HTMLElement>('.subview'));
}
