import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../Button";
import { Popover } from "../Popover";
import { type ControlState, HELD } from "../../connection-status";

/** The trigger's state, and a standing reason folded into its name: it stays focusable and names why; a running
 * action of its owner still shows as running (Studio issue 624). */
type TriggerBlock = { blockedTriggerName?: string | undefined; state?: ControlState | undefined };

/** A trigger Button and the shared Popover it opens; the caller owns whether it is open. */
export function MonitorPopover({ label, children, className, triggerVariant, state, blockedTriggerName, content, open, onToggle, onClose, panelClass, panelLabel }: {
  label: string; children: ComponentChildren; className?: string; triggerVariant?: "plain" | "picker-value";
  /** Trigger content when it is richer than `label`. */
  content?: ComponentChildren;
  open: boolean; onToggle: () => void; onClose: () => void; panelClass: string; panelLabel: string;
} & TriggerBlock) {
  const treatment = triggerVariant === "picker-value" ? { variant: triggerVariant } as const : { variant: triggerVariant };
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return <div class={className}>
    <Button buttonRef={setTrigger} label={blockedTriggerName} state={blockedTriggerName && state?.kind !== "running" ? HELD : state} {...treatment}
      aria-expanded={open} aria-haspopup="dialog" onClick={onToggle}>{content ?? <span>{label}</span>}</Button>
    <Popover open={open} anchor={trigger} align="start" onClose={onClose} className={panelClass} dialogLabel={panelLabel} focusOnOpen>{children}</Popover>
  </div>;
}
