import { tabStops, visibleFocusTarget } from "../../focus";
import { useFloatingSurface } from "../OverlayHost";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";

/** The panel hangs from the anchor edge it opens at: `top` below or at a pointer, `bottom` above. */
export type PanelPlacement = { left: number; maxHeight: number } & ({ top: number; bottom?: never } | { bottom: number; top?: never });

type Rect = { left: number; right: number; top: number; bottom: number };
type Size = { width: number; height: number };
type Viewport = { width: number; height: number };

export function placePointerMenu(point: { x: number; y: number }, panel: Size, viewport: Viewport, gutter: number): PanelPlacement {
  const right = point.x + panel.width;
  const left = right <= viewport.width - gutter ? point.x : Math.max(gutter, point.x - panel.width);
  const top = Math.max(gutter, Math.min(point.y, viewport.height - gutter - panel.height));
  return { left, top, maxHeight: Math.max(1, viewport.height - top - gutter) };
}

/** Opens below when the panel fits or below has more room, else above; the height never exceeds the room on that side. */
export function placePanel(anchor: Rect, panel: Size, viewport: Viewport, gutter: number, align: "start" | "end" = "end"): PanelPlacement {
  const left = Math.max(gutter, Math.min(align === "start" ? anchor.left : anchor.right - panel.width, viewport.width - gutter - panel.width));
  const below = viewport.height - anchor.bottom - gutter;
  const above = anchor.top - gutter;
  return below >= panel.height || below >= above ? { left, top: anchor.bottom, maxHeight: Math.max(1, below) }
    : { left, bottom: viewport.height - anchor.top, maxHeight: Math.max(1, above) };
}

function tokenPixels(name: string): number {
  const parsed = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function Popover({ open, anchor, returnFocusTo, onClose, children, className = "", pointerPosition = null, focusOnOpen = false, align = "end", dialogLabel }: {
  open: boolean;
  focusOnOpen?: boolean;
  anchor: HTMLElement | null;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
  children: ComponentChildren;
  className?: string;
  pointerPosition?: { x: number; y: number } | null;
  /** The anchor edge the panel lines up with. */
  align?: "start" | "end";
  /** Names the panel as a dialog when its content is not a menu or a self-named surface. */
  dialogLabel?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  // The element the panel hung from stays its return target when the caller clears the anchor to close it.
  const placedAt = useRef(anchor);
  if (anchor) placedAt.current = anchor;
  const { slot, dismiss } = useFloatingSurface(open, anchor, () => panel.current, onClose, () => returnFocusTo === undefined ? placedAt.current : returnFocusTo);
  const [point, setPoint] = useState<PanelPlacement>();

  useLayoutEffect(() => {
    if (!open) { setPoint(undefined); return; }
    if (!anchor && !pointerPosition) { setPoint(undefined); return; }
    const base = layer.current;
    if (!base) return;
    // The panel's own size change (entries that arrive after open) moves it only along the row: it keeps the side and
    // the edge it hangs from, and is clamped back inside the layer (Studio 643).
    const place = (along = false) => {
      const panelRect = panel.current?.getBoundingClientRect();
      if (!panelRect) return;
      const margin = tokenPixels("--space-12");
      // The fixed layer is the box the panel is positioned in; the window can differ from it (an open phone keyboard).
      const box = base.getBoundingClientRect();
      let next: PanelPlacement;
      if (pointerPosition) next = placePointerMenu({ x: pointerPosition.x - box.left, y: pointerPosition.y - box.top }, panelRect, box, margin);
      else if (anchor) {
        const rect = anchor.getBoundingClientRect();
        next = placePanel({ left: rect.left - box.left, right: rect.right - box.left, top: rect.top - box.top, bottom: rect.bottom - box.top }, panelRect, box, margin, align);
      } else return;
      setPoint(current => along && current ? { ...current, left: next.left } : next);
    };
    place();
    const resized = new ResizeObserver(() => place());
    resized.observe(base);
    const grown = new ResizeObserver(() => place(true));
    if (panel.current) grown.observe(panel.current);
    const scrolled = () => place();
    document.addEventListener("scroll", scrolled, true);
    return () => { resized.disconnect(); grown.disconnect(); document.removeEventListener("scroll", scrolled, true); };
  }, [open, slot, anchor, pointerPosition?.x, pointerPosition?.y, align]);

  const placed = point !== undefined;
  useLayoutEffect(() => {
    const surface = panel.current;
    if (open && placed && focusOnOpen && surface) (tabStops(surface)[0] ?? surface).focus();
  }, [open, placed, focusOnOpen]);

  useEffect(() => {
    if (!open) return;
    const tab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const surface = panel.current;
      // The focused control was removed or disabled: the browser continues from its place in the panel.
      if (focusOnOpen && document.activeElement === document.body) return;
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
    dismiss();
  };
  if (!open || !slot) return null;
  const edge = (value: number | undefined) => value === undefined ? "auto" : `${value}px`;
  // Style properties, not inline geometry, so a panel class can keep its phone sheet.
  const style = point ? { "--popover-left": edge(point.left), "--popover-top": edge(point.top), "--popover-bottom": edge(point.bottom),
    "--popover-max-height": edge(point.maxHeight) } : { visibility: "hidden" };
  return createPortal(<>
    <div ref={layer} class="popover-dismiss-layer" aria-hidden="true" onPointerDown={consumeOutsidePointerDown} onClick={consumeOutsideClick} onAuxClick={consumeOutsideClick} onContextMenu={consumeOutsideClick} />
    {open ? <div ref={panel} data-keyboard-layer tabIndex={-1} role={dialogLabel === undefined ? undefined : "dialog"} aria-label={dialogLabel} class={`popover-panel ${className}`.trim()} style={style}>{children}</div> : null}
  </>, slot);
}
