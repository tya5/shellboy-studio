// For native buttons and button-backed treeitems with an aria-label or a name
// from content. Decorative, aria-hidden descendants do not name the control.
export function buttonAccessibleName(button: HTMLButtonElement): string {
  const label = button.getAttribute("aria-label")?.trim();
  if (label) return label;
  const content = button.cloneNode(true) as HTMLButtonElement;
  content.querySelectorAll('[aria-hidden="true"], [hidden]').forEach(node => node.remove());
  return (content.textContent ?? "").trim().replace(/\s+/g, " ");
}
