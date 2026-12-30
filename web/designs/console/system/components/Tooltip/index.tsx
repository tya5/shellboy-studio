import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

type TooltipContent = string | { title?: string; code?: string };

export type TooltipOptions = {
  label?: string;
  descriptionId?: string;
  /** Reads the text to show from the element the pointer or focus reached; no text means no bubble. */
  measure?: (anchor: HTMLElement) => TooltipContent | undefined | Promise<TooltipContent | undefined>;
  restMs?: number;
  /** Identity of the measured words and slots, independent of the measurement function. */
  revision?: string | object;
  /** The trigger declines its action and the text says why: a tap opens the bubble, as touch has no hover (Studio issue 671). */
  tap?: boolean;
};

/**
 * The shared hover and focus behavior. A component that cannot add a wrapper element (a row whose
 * layout selects its direct children) spreads `handlers` on its existing focusable trigger and renders `bubble` as a sibling.
 */
export function useTooltip({ label, descriptionId, measure, restMs, revision, tap = false }: TooltipOptions) {
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const hover = useRef(false);
  const focus = useRef(false);
  const tapped = useRef(false);
  const dismissed = useRef(false);
  const [measured, setMeasured] = useState<{ content: TooltipContent }>();
  const rest = useRef<ReturnType<typeof setTimeout>>();
  const visit = useRef(0);
  const sampling = useRef(false);
  const read = useRef(measure);
  read.current = measure;
  const invalidate = () => { clearTimeout(rest.current); visit.current++; };
  const text = measure ? measured?.content : label;
  const hide = () => {
    const node = tip.current;
    if (node?.hidePopover && node.matches(":popover-open")) node.hidePopover();
  };
  const clearMeasurement = () => { invalidate(); sampling.current = false; setMeasured(undefined); hide(); };
  const update = () => {
    const node = tip.current;
    if (!text || sampling.current || dismissed.current || !(hover.current || focus.current || tapped.current) || !anchor.current || !node?.showPopover) { hide(); return; }
    if (!node.matches(":popover-open")) node.showPopover();
    const rect = anchor.current.getBoundingClientRect();
    const gutter = parseFloat(getComputedStyle(node).getPropertyValue("--space-12")) || 0;
    const size = node.getBoundingClientRect();
    node.style.left = `${Math.max(gutter, Math.min((rect.left + rect.right - size.width) / 2, innerWidth - gutter - size.width))}px`;
    node.style.top = `${rect.top >= size.height ? rect.top - size.height : rect.bottom}px`;
  };
  useEffect(() => {
    const dismiss = () => { dismissed.current = true; tapped.current = false; clearMeasurement(); };
    const elsewhere = (event: PointerEvent) => { if (tapped.current && event.target instanceof Node && !anchor.current?.contains(event.target)) { tapped.current = false; if (!hover.current && !focus.current) clearMeasurement(); } };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") dismiss(); };
    addEventListener("keydown", escape);
    addEventListener("pointerdown", elsewhere, true);
    addEventListener("scroll", dismiss, true);
    addEventListener("resize", dismiss);
    return () => {
      invalidate();
      removeEventListener("keydown", escape);
      removeEventListener("pointerdown", elsewhere, true);
      removeEventListener("scroll", dismiss, true);
      removeEventListener("resize", dismiss);
    };
  }, []);
  const reach = (element: HTMLElement, delay?: number) => {
    anchor.current = element;
    if (!measure) { update(); return; }
    invalidate();
    const ticket = visit.current;
    sampling.current = true;
    const complete = (next: TooltipContent | undefined) => {
      if (ticket !== visit.current) return;
      sampling.current = false;
      if (next === undefined) hide();
      setMeasured(next === undefined ? undefined : { content: next });
    };
    const sample = () => {
      const next = read.current?.(element);
      if (next instanceof Promise) {
        hide();
        void next.then(complete);
      } else complete(next);
    };
    if (delay === undefined) sample();
    else { hide(); rest.current = setTimeout(sample, delay); }
  };
  useLayoutEffect(() => {
    if (revision === undefined) return;
    clearMeasurement();
    if (anchor.current && !dismissed.current && (hover.current || focus.current)) {
      reach(anchor.current, focus.current ? undefined : restMs);
    }
  }, [revision]);
  // The words a tap opened go with the reason; the next reason waits for its own tap.
  useEffect(() => { if (!tap) tapped.current = false; update(); }, [text, measured, tap]);
  const leave = () => {
    if (!(hover.current || focus.current || tapped.current)) clearMeasurement();
    else update();
  };
  const handlers: Pick<JSX.HTMLAttributes<HTMLElement>, "onPointerEnter" | "onPointerLeave" | "onPointerUp" | "onFocusIn" | "onFocusOut"> = {
    onPointerEnter: event => {
      if (event.pointerType === "touch") return;
      hover.current = true; dismissed.current = false; reach(event.currentTarget, focus.current ? undefined : restMs);
    },
    onPointerLeave: () => { hover.current = false; leave(); },
    onPointerUp: event => {
      if (!tap || event.pointerType !== "touch") return;
      tapped.current = true; dismissed.current = false; reach(event.currentTarget);
    },
    onFocusIn: event => {
      focus.current = event.target instanceof HTMLElement && event.target.matches(":focus-visible");
      if (focus.current) { dismissed.current = false; reach(event.currentTarget); }
    },
    onFocusOut: () => { focus.current = false; tapped.current = false; leave(); },
  };
  return { handlers, bubble: { tip, text, descriptionId } };
}

type BubbleState = ReturnType<typeof useTooltip>["bubble"];
export function TooltipBubble({ tip, text, descriptionId }: BubbleState) {
  return <span ref={tip} popover="manual" class="tooltip-bubble" data-structured={typeof text === "object" || undefined} id={descriptionId} role={descriptionId ? "tooltip" : undefined} aria-hidden={descriptionId ? undefined : true}>{typeof text === "string" ? text : text && <>{text.title && <span class="tooltip-bubble__title">{text.title}</span>}{text.code && <code class="tooltip-bubble__code">{text.code}</code>}</>}</span>;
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
