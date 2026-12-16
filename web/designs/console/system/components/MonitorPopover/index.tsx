import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../../../ui-core/src";
import { Button } from "../Button";

type TriggerBlock =
  | { blockedTriggerName: string; disabled?: never; disabledReason?: never }
  | { blockedTriggerName?: never; disabled?: boolean; disabledReason?: string };

export function MonitorPopover({ label, children, className = "", preview = false, triggerVariant, disabled, disabledReason, blockedTriggerName, content, controlled }: { label: string; children: ComponentChildren; className?: string; preview?: boolean; triggerVariant?: "ghost" | "picker-value"; /** Trigger content when it is richer than `label`. */ content?: ComponentChildren; controlled?: { open: boolean; toggle: () => void; close: () => void; panelClass: string; panelLabel: string; focusSearch?: boolean } } & TriggerBlock) {
  const treatment = triggerVariant === "picker-value" ? { variant: triggerVariant } as const : { variant: triggerVariant };
  const [localOpen, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const open = controlled?.open ?? localOpen;
  const close = controlled?.close;
  const focusSearch = controlled?.focusSearch;
  useLayoutEffect(() => {
    if (open && focusSearch) root.current?.querySelector("input")?.focus();
  }, [open, focusSearch]);
  useLayoutEffect(() => {
    if (!open && !hover) return;
    const press = (e: Event) => { if (!root.current?.contains(e.target as Node)) { if (close) close(); else setOpen(false); } };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !isImeKeydown(e)) { setHover(false); if (open) { e.preventDefault(); if (close) close(); else setOpen(false); root.current?.querySelector("button")?.focus(); } } };
    document.addEventListener("pointerdown", press); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", press); document.removeEventListener("keydown", key); };
  }, [open, hover, close]);
  return <div class={`monitor-popover ${className}`} ref={root} onKeyDown={event => {
    if (!controlled?.open || event.key !== "Escape" || event.defaultPrevented || isImeKeydown(event)) return;
    // Consume Escape before a parent view's document listener can close the view.
    event.preventDefault();
    event.stopPropagation();
    setHover(false);
    controlled.close();
    root.current?.querySelector("button")?.focus();
  }} onMouseEnter={() => { if (preview) setHover(true); }} onMouseLeave={() => setHover(false)} onFocusIn={() => { if (preview) setHover(true); }} onFocusOut={(e) => { if (!root.current?.contains(e.relatedTarget as Node)) setHover(false); }}><Button label={blockedTriggerName} aria-disabled={blockedTriggerName ? true : undefined} disabled={blockedTriggerName ? undefined : disabled} disabledReason={disabledReason} {...treatment} aria-expanded={open || hover} aria-haspopup={controlled ? "dialog" : undefined} onClick={blockedTriggerName ? undefined : () => controlled ? controlled.toggle() : setOpen(!open)}>{content ?? <span>{label}</span>}</Button>{open || hover ? <div class={controlled?.panelClass ?? "monitor-popover-panel"} role={controlled ? "dialog" : "group"} aria-label={controlled?.panelLabel ?? label}>{children}</div> : null}</div>;
}
