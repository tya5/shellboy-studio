const roots = {
  branches: '.branches-main',
  inbox: '.inbox',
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

/** Reveal one DocumentTabs face in its own horizontal lane, never in History. */
export function revealDocumentTab(root: HTMLElement, face: HTMLElement): void {
  if (!root.matches('[data-document-tab-lane]') || face.parentElement !== root || root.closest('.scroll-frame > .scroll')) return;
  const row = root.getBoundingClientRect(), tab = face.getBoundingClientRect();
  // Round outward: the scrollport can quantize the requested position.
  const delta = tab.left < row.left ? Math.floor(tab.left - row.left) : tab.right > row.right ? Math.ceil(tab.right - row.right) : 0;
  if (delta) writeDocumentTabPosition(root, root.scrollLeft + delta);
}

function writeDocumentTabPosition(root: HTMLElement, left: number) {
  root.scrollLeft = left;
}

/** The desktop pane owns its scroll; at phone width the enclosing SubView owns it. */
export function subviewScrollport(pane: HTMLElement | null | undefined) {
  if (!pane?.matches('.subview-main')) return;
  return ownedScrollport('subview', getComputedStyle(pane).overflowY === 'auto' ? pane : pane.closest<HTMLElement>('.subview'));
}
