import { createContext, type ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../../../ui-core/src";
import { returnFocusAfterCommit, tabStops, visibleFocusTarget } from "../../focus";
import "./style.css";

type Child = { slot: HTMLElement; close: () => void; returnFocus: () => HTMLElement | null };
const modalSelector = 'dialog[data-overlay-modal][open]';

function createOwner(onFocusReturn: (completion: Promise<void>) => void) {
  const layers: (Child & { scope: Element | null })[] = [];
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || isImeKeydown(event)) return;
    const target = event.target instanceof Element ? event.target : document.activeElement;
    const scope = target?.closest(modalSelector) ?? null;
    // Root containment includes portaled dialogs; only the owning scope can claim Escape.
    const active = [...layers].reverse().find(child => child.scope === scope &&
      (scope !== null || child.slot.contains(target) || child.returnFocus() === target));
    if (!active) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    active.close();
    (visibleFocusTarget(active.returnFocus()) ?? (scope ? tabStops(scope).find(node => !active.slot.contains(node)) : null))?.focus();
  };
  return {
    escape,
    returnFocus(resolve: () => HTMLElement | null, previous: Element | null, owned: boolean) {
      const completion = returnFocusAfterCommit(resolve, previous, owned);
      onFocusReturn(completion);
      return completion;
    },
    register(child: Child) {
      const entry = { ...child, scope: child.slot.closest(modalSelector) };
      layers.push(entry);
      return () => { const index = layers.indexOf(entry); if (index !== -1) layers.splice(index, 1); };
    },
    retire(dialog: HTMLDialogElement) {
      for (const child of [...layers].reverse()) if (dialog.contains(child.slot)) child.close();
    },
    slot(root: HTMLElement, anchor: HTMLElement | null) {
      const modal = anchor?.closest<HTMLDialogElement>(modalSelector);
      return modal ? modal.querySelector<HTMLElement>(":scope > [data-overlay-slot]") : root;
    },
  };
}

const Host = createContext<{ root: HTMLElement | null; owner: ReturnType<typeof createOwner> } | null>(null);

export function OverlayHost({ children, onFocusReturn }: { children: ComponentChildren; onFocusReturn?: (completion: Promise<void>) => void }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const focusReturn = useRef(onFocusReturn);
  focusReturn.current = onFocusReturn;
  const [owner] = useState(() => createOwner(completion => focusReturn.current?.(completion)));
  useLayoutEffect(() => {
    document.addEventListener("keydown", owner.escape, true);
    return () => document.removeEventListener("keydown", owner.escape, true);
  }, [owner]);
  return <Host.Provider value={{ root, owner }}>{children}<div data-overlay-root ref={setRoot} /></Host.Provider>;
}

export function ModalOverlaySlot() { return <div data-overlay-slot />; }

export function ModalSurface({ children }: { children: ComponentChildren }) {
  const host = useContext(Host);
  return host?.root ? createPortal(children, host.root) : null;
}

export function useOverlayOwner() { return useContext(Host)?.owner; }

export function useFloatingSurface(open: boolean, anchor: HTMLElement | null, close: () => void, returnFocus: () => HTMLElement | null) {
  const host = useContext(Host);
  const owner = host?.owner;
  const slot = host?.root ? host.owner.slot(host.root, anchor) : null;
  const latest = useRef({ close, returnFocus });
  latest.current = { close, returnFocus };
  useLayoutEffect(() => {
    if (!open || !slot || !owner) return;
    return owner.register({ slot, close: () => latest.current.close(), returnFocus: () => latest.current.returnFocus() });
  }, [open, slot, owner]);
  return slot;
}
