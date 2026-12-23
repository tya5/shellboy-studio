import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../Button";
import { Popover } from "../Popover";

type TriggerBlock =
  | { blockedTriggerName: string; disabled?: never; disabledReason?: never }
  | { blockedTriggerName?: never; disabled?: boolean; disabledReason?: string };

/** A trigger Button and the shared Popover it opens; the caller owns whether it is open. */
export function MonitorPopover({ label, children, className, triggerVariant, disabled, disabledReason, blockedTriggerName, content, open, onToggle, onClose, panelClass, panelLabel }: {
  label: string; children: ComponentChildren; className?: string; triggerVariant?: "ghost" | "picker-value";
  /** Trigger content when it is richer than `label`. */
  content?: ComponentChildren;
  open: boolean; onToggle: () => void; onClose: () => void; panelClass: string; panelLabel: string;
} & TriggerBlock) {
  const treatment = triggerVariant === "picker-value" ? { variant: triggerVariant } as const : { variant: triggerVariant };
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return <div class={className}>
    <Button buttonRef={setTrigger} label={blockedTriggerName} aria-disabled={blockedTriggerName ? true : undefined} disabled={blockedTriggerName ? undefined : disabled} disabledReason={disabledReason} {...treatment}
      aria-expanded={open} aria-haspopup="dialog" onClick={blockedTriggerName ? undefined : onToggle}>{content ?? <span>{label}</span>}</Button>
    <Popover open={open} anchor={trigger} align="start" onClose={onClose} className={panelClass} dialogLabel={panelLabel} focusOnOpen>{children}</Popover>
  </div>;
}
