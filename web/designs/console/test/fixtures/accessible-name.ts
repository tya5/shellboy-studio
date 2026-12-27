// For native buttons and button-backed treeitems with an aria-label or a name
// from content. Decorative, aria-hidden descendants do not name the control.
export function buttonAccessibleName(button: HTMLButtonElement): string {
  const label = button.getAttribute("aria-label")?.trim();
  if (label) return label;
  const content = button.cloneNode(true) as HTMLButtonElement;
  content.querySelectorAll('[aria-hidden="true"], [hidden]').forEach(node => node.remove());
  return (content.textContent ?? "").trim().replace(/\s+/g, " ");
}

// The aria-describedby text of an element, read from its referenced (possibly hidden) nodes: a node's aria-label, else its text.
export function accessibleDescription(element: Element): string {
  return (element.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
    .map(id => {
      const node = (element.getRootNode() as ParentNode).querySelector(`[id="${id}"]`);
      return (node?.getAttribute("aria-label") ?? node?.textContent)?.trim() ?? "";
    }).filter(Boolean).join(" ");
}

// The rendered text of an element: hidden description nodes are not shown.
export function visibleText(element: Element): string {
  const content = element.cloneNode(true) as Element;
  content.querySelectorAll("[hidden]").forEach(node => node.remove());
  return content.textContent ?? "";
}

// Groups can be named by references, an explicit label, or a fieldset legend.
export function groupAccessibleName(group: Element): string {
  const refs = group.getAttribute("aria-labelledby")?.trim().split(/\s+/) ?? [];
  const referenced = refs.map(id => group.ownerDocument.getElementById(id)?.textContent?.trim()).filter(Boolean).join(" ");
  return referenced || group.getAttribute("aria-label")?.trim() || group.querySelector(":scope > legend")?.textContent?.trim() || "";
}
