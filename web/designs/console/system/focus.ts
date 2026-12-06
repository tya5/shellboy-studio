import { createContext } from "preact";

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

type FocusDisposition = "preserved" | "restored" | "unavailable";
type ResolveFocus = () => HTMLElement | null;

function commitFocus(resolve: ResolveFocus, previous: Element | null): FocusDisposition {
  const active = document.activeElement;
  if (active && active !== document.body && active !== previous && active.isConnected) return "preserved";
  const target = visibleFocusTarget(resolve());
  if (!target) return "unavailable";
  target.focus();
  return document.activeElement === target ? "restored" : "unavailable";
}

/** Resolve after Preact's synchronous DOM commit, not while a surface unmounts. */
export function returnFocusAfterCommit(resolve: ResolveFocus, previous: Element | null = null) {
  return Promise.resolve().then(() => commitFocus(resolve, previous));
}

/** One decision for surfaces that can retire together in the same commit. */
export function createCommittedFocusReturn() {
  let origin: { previous: Element; resolve: ResolveFocus } | undefined;
  let pending = false;
  let completion: Promise<FocusDisposition> | undefined;
  return {
    get completion() { return completion; },
    request(previous: Element | null, resolve: ResolveFocus) {
      if (previous && !origin) origin = { previous, resolve };
      if (pending) return;
      pending = true;
      completion = Promise.resolve().then(() => {
        const selected = origin;
        origin = undefined;
        pending = false;
        return selected ? commitFocus(selected.resolve, selected.previous) : "preserved";
      });
    },
  };
}

export const CommittedFocusScope = createContext<ReturnType<typeof createCommittedFocusReturn> | undefined>(undefined);

export function visibleFocusTarget(node: HTMLElement | null | undefined): HTMLElement | null {
  if (!node?.isConnected || node.matches(':disabled') || node.closest('[hidden],[inert],dialog:not([open])')) return null;
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    const style = getComputedStyle(current);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
  }
  return node;
}
