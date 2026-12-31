import { createContext, type ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../../../ui-core/src";
import { tabStops, visibleFocusTarget } from "../../focus";
import { followVisibleViewport } from "../../visible-viewport";
import "./style.css";

type Child = { slot: HTMLElement; close: () => void; returnFocus: () => HTMLElement | null };
const modalSelector = 'dialog[data-overlay-modal][open]';

const keyboardLayerSelector = 'dialog[open], [role="dialog"][aria-modal="true"]:not(dialog):not([hidden]), [data-keyboard-layer]';

/** Page keys are suspended by an open layer, even when its focus target disappears. */
export function hasKeyboardLayer(document: Document, except?: Element | null): boolean {
  return Array.from(document.querySelectorAll(keyboardLayerSelector)).some(layer => layer !== except);
}

export function isLayerEscape(event: KeyboardEvent): boolean {
  return event.key === "Escape" && !event.defaultPrevented && !isImeKeydown(event);
}

function createOwner() {
  type Layer = Child & { scope: Element | null };
  const layers: Layer[] = [];
  /** A closed layer's focus goes to its return target, or else to the first stop of its open modal. */
  const restore = (layer: Layer) => {
    const scope = layer.scope?.matches(modalSelector) ? layer.scope : null;
    (visibleFocusTarget(layer.returnFocus()) ?? (scope ? tabStops(scope).find(node => !layer.slot.contains(node)) : null))?.focus();
  };
  const escape = (event: KeyboardEvent) => {
    if (!isLayerEscape(event)) return;
    const target = event.target instanceof Element ? event.target : document.activeElement;
    const scope = target?.closest(modalSelector) ?? null;
    // Focus can leave a layer without a move (its control is removed or disabled): then the topmost open layer decides.
    const nowhere = target === document.body && !document.querySelector(modalSelector);
    // Root containment includes portaled dialogs; only the owning scope can claim Escape.
    const active = [...layers].reverse().find(child => child.scope === scope &&
      (scope !== null || nowhere || child.slot.contains(target) || child.returnFocus() === target));
    if (!active) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    active.close();
    // Before the redraw: a target shown only while its layer is open (a row's menu button) is still visible.
    restore(active);
  };
  return {
    escape,
    /**
     * The one owner of where the focus goes when a layer closes, whoever closed it: Escape restores it at once, and
     * any other close (a choice, its caller) that leaves the focus nowhere restores it when the layer retires. A focus
     * the person moved elsewhere stays there.
     */
    register(child: Child) {
      const entry = { ...child, scope: child.slot.closest(modalSelector) };
      layers.push(entry);
      return () => {
        const index = layers.indexOf(entry);
        if (index !== -1) layers.splice(index, 1);
        if (!document.activeElement || document.activeElement === document.body) restore(entry);
      };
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

export function OverlayHost({ children }: { children: ComponentChildren }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [owner] = useState(createOwner);
  useLayoutEffect(() => {
    document.addEventListener("keydown", owner.escape, true);
    return () => document.removeEventListener("keydown", owner.escape, true);
  }, [owner]);
  useLayoutEffect(() => root ? followVisibleViewport(root) : undefined, [root]);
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
