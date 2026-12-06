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

function commitFocus(resolve: ResolveFocus, owns: (element: Element) => boolean): FocusDisposition {
  const active = document.activeElement;
  if (active && active !== document.body && !owns(active) && active.isConnected) return "preserved";
  const target = visibleFocusTarget(resolve());
  if (!target) return "unavailable";
  target.focus();
  return document.activeElement === target ? "restored" : "unavailable";
}

/** Resolve after Preact's synchronous DOM commit, not while a surface unmounts. */
export function returnFocusAfterCommit(resolve: ResolveFocus, previous: Element | null = null) {
  return Promise.resolve().then(() => commitFocus(resolve, element => element === previous));
}

/** One decision for surfaces that can retire together in the same commit. */
export function createCommittedFocusReturn() {
  const origins = new Set<Element>();
  let sheetOpener: ResolveFocus | undefined;
  let detail: { surface: HTMLElement; back: ResolveFocus } | undefined;
  let pending = false;
  let completion: Promise<FocusDisposition> | undefined;
  const submit = (origin: Element | null) => {
    if (origin) origins.add(origin);
    if (pending) return;
    pending = true;
    completion = Promise.resolve().then(() => {
      try {
        if (!origins.size) return "preserved";
        const destination = detail && !detail.surface.isConnected ? detail.back : sheetOpener;
        return destination ? commitFocus(destination, element => origins.has(element)) : "unavailable";
      } finally {
        sheetOpener = undefined;
        detail = undefined;
        origins.clear();
        pending = false;
      }
    });
  };
  return {
    get completion() { return completion; },
    retireSheet(origin: Element | null, opener: ResolveFocus) {
      sheetOpener = opener;
      submit(origin);
    },
    retireDetail(origin: Element | null, surface: HTMLElement, back: ResolveFocus) {
      detail = { surface, back };
      submit(origin);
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
