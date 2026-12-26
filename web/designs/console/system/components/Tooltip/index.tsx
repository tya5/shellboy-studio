import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

type TooltipOptions = {
  label?: string;
  descriptionId?: string;
  /** Reads the text to show from the element the pointer or focus reached; no text means no bubble. */
  measure?: (anchor: HTMLElement) => string | undefined;
  /** The trigger declines its action and the text says why: a tap opens the bubble, as touch has no hover (Studio issue 671). */
  tap?: boolean;
};

/**
 * The shared hover and focus behavior. A component that cannot add a wrapper element (a row whose
 * layout selects its direct children) spreads `handlers` on its existing focusable trigger and renders `bubble` as a sibling.
 */
export function useTooltip({ label, descriptionId, measure, tap = false }: TooltipOptions) {
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const hover = useRef(false);
  const focus = useRef(false);
  const tapped = useRef(false);
  const dismissed = useRef(false);
  const [measured, setMeasured] = useState<string | undefined>();
  const text = measure ? measured : label;
  const hide = () => {
    const node = tip.current;
    if (node?.hidePopover && node.matches(":popover-open")) node.hidePopover();
  };
  const update = () => {
    const node = tip.current;
    if (!text || dismissed.current || !(hover.current || focus.current || tapped.current) || !anchor.current || !node?.showPopover) { hide(); return; }
    if (!node.matches(":popover-open")) node.showPopover();
    const rect = anchor.current.getBoundingClientRect();
    const gutter = parseFloat(getComputedStyle(node).getPropertyValue("--space-12")) || 0;
    const size = node.getBoundingClientRect();
    node.style.left = `${Math.max(gutter, Math.min((rect.left + rect.right - size.width) / 2, innerWidth - gutter - size.width))}px`;
    node.style.top = `${rect.top >= size.height ? rect.top - size.height : rect.bottom}px`;
  };
  useEffect(() => {
    const dismiss = () => { dismissed.current = true; tapped.current = false; hide(); };
    const elsewhere = (event: PointerEvent) => { if (tapped.current && event.target instanceof Node && !anchor.current?.contains(event.target)) { tapped.current = false; if (!hover.current && !focus.current) hide(); } };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") dismiss(); };
    addEventListener("keydown", escape);
    addEventListener("pointerdown", elsewhere, true);
    addEventListener("scroll", dismiss, true);
    addEventListener("resize", dismiss);
    return () => {
      removeEventListener("keydown", escape);
      removeEventListener("pointerdown", elsewhere, true);
      removeEventListener("scroll", dismiss, true);
      removeEventListener("resize", dismiss);
    };
  }, []);
  // The words a tap opened go with the reason; the next reason waits for its own tap.
  useEffect(() => { if (!tap) tapped.current = false; update(); }, [text, tap]);
  const reach = (element: HTMLElement) => {
    anchor.current = element;
    if (!measure) { update(); return; }
    const next = measure(element);
    if (next === measured) update(); else setMeasured(next);
  };
  const handlers: Pick<JSX.HTMLAttributes<HTMLElement>, "onPointerEnter" | "onPointerLeave" | "onPointerUp" | "onFocusIn" | "onFocusOut"> = {
    onPointerEnter: event => {
      if (event.pointerType === "touch") return;
      hover.current = true; dismissed.current = false; reach(event.currentTarget);
    },
    onPointerLeave: () => { hover.current = false; update(); },
    onPointerUp: event => {
      if (!tap || event.pointerType !== "touch") return;
      tapped.current = true; dismissed.current = false; reach(event.currentTarget);
    },
    onFocusIn: event => {
      focus.current = event.target instanceof HTMLElement && event.target.matches(":focus-visible");
      dismissed.current = false; reach(event.currentTarget);
    },
    onFocusOut: () => { focus.current = false; tapped.current = false; update(); },
  };
  return { handlers, bubble: { tip, text, descriptionId } };
}

type BubbleState = ReturnType<typeof useTooltip>["bubble"];
export function TooltipBubble({ tip, text, descriptionId }: BubbleState) {
  return <span ref={tip} popover="manual" class="tooltip-bubble" id={descriptionId} role={descriptionId ? "tooltip" : undefined} aria-hidden={descriptionId ? undefined : true}>{text}</span>;
}

/** Text in a shared slot that ellipsizes marks itself with this attribute; `truncatedText` reads it. */
export const TRUNCATABLE = "data-truncatable";

/** The full text of every marked slot under `anchor` that is cut off now, measured on the element. */
export function truncatedText(anchor: HTMLElement): string | undefined {
  const cut = [...anchor.querySelectorAll<HTMLElement>(`[${TRUNCATABLE}]`)]
    .filter(slot => slot.scrollWidth > slot.clientWidth || slot.scrollHeight > slot.clientHeight);
  // A cut slot that holds another cut slot repeats that slot's text.
  const text = cut.filter(slot => !cut.some(inner => inner !== slot && slot.contains(inner)))
    .map(slot => slot.textContent?.trim()).filter(Boolean);
  return text.length ? text.join("\n") : undefined;
}

/** The trigger supplies its own accessible name; the floating text can also supply a description. */
export function Tooltip({ label, descriptionId, tap, className, children }: { label?: string; descriptionId?: string; tap?: boolean; className?: string; children: ComponentChildren }) {
  const { handlers, bubble } = useTooltip({ label, descriptionId, tap });
  return <span class={`tooltip-anchor ${className ?? ""}`.trim()} {...handlers}>{children}<TooltipBubble {...bubble} /></span>;
}
