const TAB_CANDIDATES = 'a[href],area[href],button,input,select,textarea,iframe,summary,[tabindex],[contenteditable],audio[controls],video[controls]';

export function tabStops(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TAB_CANDIDATES)].filter(node => {
    if (!(node instanceof HTMLElement) || node.tabIndex < 0 || node.matches(':disabled,input[type="hidden"]')
      || node.closest('[inert],[hidden]') || getComputedStyle(node).visibility === 'hidden') return false;
    for (let ancestor: HTMLElement | null = node; ancestor; ancestor = ancestor.parentElement) {
      if (getComputedStyle(ancestor).display === 'none') return false;
      const closed: HTMLElement | null = ancestor.parentElement;
      if (closed?.matches('details:not([open])') && ancestor !== closed.querySelector(':scope > summary')) return false;
    }
    return true;
  });
}

/** Resolve after Preact's synchronous DOM commit, not while a surface unmounts. */
export function returnFocusAfterCommit(resolve: () => HTMLElement | null, previous: Element | null = null, owned = true): Promise<void> {
  return Promise.resolve().then(() => {
    if (!owned) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== previous && active.isConnected) return;
    visibleFocusTarget(resolve())?.focus();
  });
}

export function visibleFocusTarget(node: HTMLElement | null | undefined): HTMLElement | null {
  if (!node?.isConnected || node.matches(':disabled') || node.closest('[hidden],[inert],dialog:not([open])')) return null;
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
  }
  return node;
}
