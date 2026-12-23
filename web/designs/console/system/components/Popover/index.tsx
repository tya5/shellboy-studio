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
  const focusedAction = useRef<HTMLElement>();
  const slot = useFloatingSurface(open, anchor, onClose, () => returnFocusTo === undefined ? anchor : returnFocusTo);
  const [point, setPoint] = useState<PanelPlacement>();

  useLayoutEffect(() => {
    if (!open) { setPoint(undefined); return; }
    if (!anchor && !pointerPosition) { setPoint(undefined); return; }
    const base = layer.current;
    if (!base) return;
    const place = () => {
      const panelRect = panel.current?.getBoundingClientRect();
      if (!panelRect) return;
      const margin = tokenPixels("--space-12");
      // The fixed layer is the box the panel is positioned in; the window can differ from it (an open phone keyboard).
      const box = base.getBoundingClientRect();
      if (pointerPosition) {
        setPoint(placePointerMenu({ x: pointerPosition.x - box.left, y: pointerPosition.y - box.top }, panelRect, box, margin));
        return;
      }
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      setPoint(placePanel({ left: rect.left - box.left, right: rect.right - box.left, top: rect.top - box.top, bottom: rect.bottom - box.top }, panelRect, box, margin, align));
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(base);
    document.addEventListener("scroll", place, true);
    return () => { resized.disconnect(); document.removeEventListener("scroll", place, true); };
  }, [open, slot, anchor, pointerPosition?.x, pointerPosition?.y, align]);

  const placed = point !== undefined;
  useLayoutEffect(() => {
    const surface = panel.current;
    if (open && placed && focusOnOpen && surface) (tabStops(surface)[0] ?? surface).focus();
  }, [open, placed, focusOnOpen]);

  useLayoutEffect(() => {
    const surface = panel.current;
    if (!open || !focusOnOpen || !surface) return;
    // A removed node fires no blur, and the content can render without this component, so the panel is watched itself.
    const removed = new MutationObserver(() => {
      const previous = focusedAction.current;
      if (!previous || surface.contains(previous)) return;
      focusedAction.current = undefined;
      if (document.activeElement === document.body) (tabStops(surface)[0] ?? surface).focus();
    });
    removed.observe(surface, { childList: true, subtree: true });
    return () => { removed.disconnect(); focusedAction.current = undefined; };
  }, [open, slot, focusOnOpen]);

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
  const edge = (value: number | undefined) => value === undefined ? "auto" : `${value}px`;
  // Style properties, not inline geometry, so a panel class can keep its phone sheet.
  const style = point ? { "--popover-left": edge(point.left), "--popover-top": edge(point.top), "--popover-bottom": edge(point.bottom),
    "--popover-max-height": edge(point.maxHeight) } : { visibility: "hidden" };
  return createPortal(<>
    <div ref={layer} class="popover-dismiss-layer" aria-hidden="true" onPointerDown={consumeOutsidePointerDown} onClick={consumeOutsideClick} onAuxClick={consumeOutsideClick} onContextMenu={consumeOutsideClick} />
    {open ? <div ref={panel} tabIndex={-1} role={dialogLabel === undefined ? undefined : "dialog"} aria-label={dialogLabel} onFocusIn={event => {
      if (focusOnOpen && event.target instanceof HTMLElement) focusedAction.current = event.target;
    }} class={`popover-panel ${className}`.trim()} style={style}>{children}</div> : null}
  </>, slot);
}
