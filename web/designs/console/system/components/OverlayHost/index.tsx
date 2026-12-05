import { createContext, type ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../../../ui-core/src";
import { tabStops, visibleFocusTarget } from "../../focus";
import "./style.css";

type Child = { slot: HTMLElement; close: () => void; returnFocus: () => HTMLElement | null };
const Root = createContext<HTMLElement | null | undefined>(undefined);
const children: Child[] = [];

export function OverlayHost({ children: content }: { children: ComponentChildren }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  return <Root.Provider value={root}>{content}<div data-overlay-root ref={setRoot} /></Root.Provider>;
}

export function ModalOverlaySlot() { return <div data-overlay-slot />; }

export function ModalSurface({ children: content }: { children: ComponentChildren }) {
  const root = useContext(Root);
  return root ? createPortal(content, root) : root === undefined ? <>{content}</> : null;
}

function containingSlot(anchor: HTMLElement | null) {
  const modal = anchor?.closest<HTMLDialogElement>('dialog[data-overlay-modal][open]');
  return modal?.querySelector<HTMLElement>(":scope > [data-overlay-slot]");
}

export function useFloatingSurface(open: boolean, anchor: HTMLElement | null, close: () => void, returnFocus: () => HTMLElement | null) {
  const root = useContext(Root);
  const slot = containingSlot(anchor) ?? root ?? (root === undefined ? document.body : null);
  const latest = useRef({ close, returnFocus });
  latest.current = { close, returnFocus };
  useLayoutEffect(() => {
    if (!open || !slot) return;
    const entry = { slot, close: () => latest.current.close(), returnFocus: () => latest.current.returnFocus() };
    children.push(entry);
    if (children.length === 1) document.addEventListener("keydown", escape, true);
    return () => {
      const index = children.indexOf(entry);
      if (index >= 0) children.splice(index, 1);
      if (!children.length) document.removeEventListener("keydown", escape, true);
    };
  }, [open, slot]);
  return slot;
}

function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || isImeKeydown(event)) return;
  const scope = (event.target instanceof Element ? event.target : document.activeElement)?.closest('dialog[data-overlay-modal][open]');
  const entry = [...children].reverse().find(child => (child.slot.closest('dialog[data-overlay-modal][open]') ?? null) === (scope ?? null));
  if (!entry) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  entry.close();
  const target = visibleFocusTarget(entry.returnFocus());
  (target ?? (scope ? tabStops(scope).find(node => !entry.slot.contains(node)) : null))?.focus();
}

export function retireModalChildren(dialog: HTMLDialogElement) {
  // These are dismissal callbacks, not child focus restoration paths.
  for (const child of [...children].reverse()) if (dialog.contains(child.slot)) child.close();
}
