/** Rotate the other siblings when reconciliation would detach the focused pane. */
export function preservePaneFocus(container: HTMLElement): () => void {
  const insert = container.insertBefore;
  container.insertBefore = function (node, reference) {
    if (node.parentNode !== this || !(node instanceof HTMLElement) ||
        !node.hasAttribute("data-conversation-thread") || !node.contains(document.activeElement)) {
      return insert.call(this, node, reference) as typeof node;
    }
    if (node === reference || node.nextSibling === reference) return node;
    const siblings = Array.from(this.childNodes);
    const from = siblings.indexOf(node), to = reference === null ? siblings.length : siblings.indexOf(reference as ChildNode);
    if (to < 0) return insert.call(this, node, reference) as typeof node;
    const next = node.nextSibling;
    for (const sibling of from < to ? siblings.slice(from + 1, to) : siblings.slice(to, from)) {
      insert.call(this, sibling, from < to ? node : next);
    }
    return node;
  };
  return () => { container.insertBefore = insert; };
}
