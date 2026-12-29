import { useLayoutEffect, useRef, useState } from "preact/hooks";

export function LayoutSeparator({ side, label, controls, width, min, max, disabled, onPreview, onWidth, cut }: {
  side: "left" | "right" | "column";
  label: string;
  controls: string;
  width: number;
  min: number;
  max: number;
  disabled?: boolean;
  cut?: unknown;
  onPreview: (width: number | undefined) => void;
  onWidth: (width: number) => void;
}) {
  const drag = useRef<{ pointerId: number; element: HTMLDivElement; originX: number; next: number }>();
  const preview = useRef(onPreview);
  preview.current = onPreview;
  const [shown, setShown] = useState<number>();
  const finish = (pointerId?: number, commit = false) => {
    const current = drag.current;
    if (!current || (pointerId !== undefined && current.pointerId !== pointerId)) return;
    drag.current = undefined;
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
    setShown(undefined);
    preview.current(undefined);
    if (commit && current.next !== width) onWidth(current.next);
  };
  useLayoutEffect(() => {
    if (disabled) return;
    const cancel = () => finish();
    const escape = (event: KeyboardEvent) => {
      if (!drag.current || event.defaultPrevented || event.key !== "Escape" || overlayKey(event)) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    addEventListener("resize", cancel);
    addEventListener("keydown", escape, true);
    return () => { removeEventListener("resize", cancel); removeEventListener("keydown", escape, true); cancel(); };
  }, [disabled, width, min, max, cut]);

  if (disabled) return null;
  const direction = side === "right" ? -1 : 1;
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return <div class="layout-separator" data-edge={side} role="separator" aria-orientation="vertical"
    aria-label={label} aria-controls={controls} aria-valuemin={min} aria-valuemax={Number.isFinite(max) ? max : undefined} aria-valuenow={shown ?? width} tabIndex={0}
    onPointerDown={event => {
      if (drag.current || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      const element = event.currentTarget;
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, element, originX: event.clientX, next: width };
    }}
    onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId || !event.isPrimary) return;
      current.next = clamp(width + direction * (event.clientX - current.originX));
      setShown(current.next);
      onPreview(current.next);
    }}
    onPointerUp={event => finish(event.pointerId, true)} onPointerCancel={event => finish(event.pointerId)}
    onLostPointerCapture={event => finish(event.pointerId)}
    onKeyDown={event => {
      if (event.defaultPrevented || overlayKey(event) || drag.current) return;
      const step = event.shiftKey ? 32 : 16;
      const next = side !== "column" && event.key === "Home" ? min : side !== "column" && event.key === "End" ? max
        : event.key === "ArrowLeft" ? width - direction * step
        : event.key === "ArrowRight" ? width + direction * step : undefined;
      if (next === undefined) return;
      event.preventDefault();
      const committed = clamp(next);
      if (committed !== width) onWidth(committed);
    }}><span aria-hidden="true" /></div>;
}

function overlayKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229 ||
    document.activeElement?.closest("[data-overlay-root], [data-overlay-slot], dialog[open]") != null;
}
