import { tabStops, visibleFocusTarget } from "../../focus";
import { useFloatingSurface } from "../OverlayHost";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";

export type PanelPlacement = { left: number; top: number; maxHeight: number };

type Rect = { left: number; right: number; top: number; bottom: number };
type Size = { width: number; height: number };
type Viewport = { width: number; height: number };

export function placePointerMenu(point: { x: number; y: number }, panel: Size, viewport: Viewport, gutter: number): PanelPlacement {
  const right = point.x + panel.width;
  const left = right <= viewport.width - gutter ? point.x : Math.max(gutter, point.x - panel.width);
  const top = Math.max(gutter, Math.min(point.y, viewport.height - gutter - panel.height));
  return { left, top, maxHeight: Math.max(1, viewport.height - top - gutter) };
}

export function placePanel(anchor: Rect, panel: Size, viewport: Viewport, gutter: number): PanelPlacement {
  const left = Math.max(gutter, Math.min(anchor.right - panel.width, viewport.width - gutter - panel.width));
  const below = viewport.height - anchor.bottom - gutter;
  const above = anchor.top - gutter;
  const top = below >= panel.height || below >= above ? anchor.bottom : Math.max(gutter, anchor.top - Math.min(panel.height, above));
  return { left, top, maxHeight: Math.max(1, viewport.height - top - gutter) };
}

function tokenPixels(name: string): number {
  const parsed = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function Popover({ open, anchor, returnFocusTo, onClose, children, className = "", pointerPosition = null, focusOnOpen = false }: {
  open: boolean;
  focusOnOpen?: boolean;
  anchor: HTMLElement | null;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
  children: ComponentChildren;
  className?: string;
  pointerPosition?: { x: number; y: number } | null;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const focusedAction = useRef<HTMLElement>();
  const slot = useFloatingSurface(open, anchor, onClose, () => returnFocusTo === undefined ? anchor : returnFocusTo);
  const [point, setPoint] = useState<PanelPlacement>();

  useLayoutEffect(() => {
    if (!open) { setPoint(undefined); return; }
    if (!anchor && !pointerPosition) { setPoint(undefined); return; }
    const place = () => {
      if (pointerPosition) {
        const margin = tokenPixels("--space-12");
        const panelRect = panel.current?.getBoundingClientRect();
        if (!panelRect) return;
        setPoint(placePointerMenu(pointerPosition, panelRect, { width: window.innerWidth, height: window.innerHeight }, margin));
        return;
      }
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const margin = tokenPixels("--space-12");
      const panelRect = panel.current?.getBoundingClientRect();
      if (!panelRect) return;
      setPoint(placePanel(rect, panelRect, { width: window.innerWidth, height: window.innerHeight }, margin));
    };
    place();
    addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    return () => { removeEventListener("resize", place); document.removeEventListener("scroll", place, true); };
  }, [open, slot, anchor, pointerPosition?.x, pointerPosition?.y]);

  const placed = point !== undefined;
  useLayoutEffect(() => {
    const surface = panel.current;
    if (open && placed && focusOnOpen && surface) (tabStops(surface)[0] ?? surface).focus();
  }, [open, placed, focusOnOpen]);

  useLayoutEffect(() => {
    const surface = panel.current;
    if (!open || !focusOnOpen || !surface) { focusedAction.current = undefined; return; }
    const previous = focusedAction.current;
    if (previous && !surface.contains(previous)) {
      focusedAction.current = undefined;
      if (document.activeElement === document.body) (tabStops(surface)[0] ?? surface).focus();
    }
  });

  useEffect(() => {
    if (!open) return;
    const tab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const surface = panel.current;
      if (focusOnOpen && surface?.contains(document.activeElement)) {
        const actions = tabStops(surface);
        if (actions.length && document.activeElement !== (event.shiftKey ? actions[0] : actions.at(-1))) return;
        // The portal's DOM order differs from the disclosure's order at its anchor.
        const scope = anchor?.closest('dialog[open]') ?? document;
        const stops = tabStops(scope).filter(node => !surface.contains(node));
        const anchorIndex = anchor ? stops.indexOf(anchor) : -1;
        const destination = event.shiftKey ? visibleFocusTarget(returnFocusTo === undefined ? anchor : returnFocusTo)
          : anchorIndex < 0 ? undefined : stops[anchorIndex + 1];
        if (destination) { event.preventDefault(); destination.focus(); }
      }
      onClose();
    };
    document.addEventListener("keydown", tab);
    return () => document.removeEventListener("keydown", tab);
  }, [open, onClose, focusOnOpen, anchor, returnFocusTo]);

  const consumeOutsidePointerDown = (event: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const consumeOutsideClick = (event: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  if (!open || !slot) return null;
  const style: JSX.CSSProperties = point ? { left: `${point.left}px`, top: `${point.top}px`, maxHeight: `${point.maxHeight}px` } : { visibility: "hidden" };
  return createPortal(<>
    <div class="popover-dismiss-layer" aria-hidden="true" onPointerDown={consumeOutsidePointerDown} onClick={consumeOutsideClick} onAuxClick={consumeOutsideClick} onContextMenu={consumeOutsideClick} />
    {open ? <div ref={panel} tabIndex={-1} onFocusIn={event => {
      if (focusOnOpen && event.target instanceof HTMLElement) focusedAction.current = event.target;
    }} class={`popover-panel ${className}`.trim()} style={style}>{children}</div> : null}
  </>, slot);
}
