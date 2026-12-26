import { SchedulerContext } from "../../scheduler-context";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "../Button";
import { type Control, type ControlState, READY, UNAVAILABLE } from "../../connection-status";

export function CopyButton({ text, label, name, state, copiedLabel, failedLabel, emptyReason, treatment = "icon", canCopy }: { text: string; label: string; name?: string | undefined; state?: ControlState | undefined; copiedLabel: string; failedLabel?: string; emptyReason?: string; treatment?: "icon" | "text"; canCopy?: () => boolean }) {
  const scheduler = useContext(SchedulerContext);
  const [status, setStatus] = useState<"copied" | "failed">();
  const attempt = useRef(0);
  // Nothing to copy: its reason when the caller has one, else natively unavailable (Studio issue 624).
  const empty: Control = text ? { state: state ?? READY } : emptyReason ? { state: READY, reason: emptyReason } : { state: UNAVAILABLE };
  const timer = useRef<() => void>();
  useEffect(() => () => { attempt.current++; timer.current?.(); }, []);
  const copy = async () => {
    if (canCopy && !canCopy()) return;
    const id = ++attempt.current;
    timer.current?.();
    setStatus(undefined);
    try {
      await navigator.clipboard.writeText(text);
      if (id !== attempt.current || (canCopy && !canCopy())) return;
      setStatus("copied");
    } catch {
      if (id !== attempt.current || (canCopy && !canCopy())) return;
      setStatus("failed");
    }
    timer.current = scheduler.timeout(() => setStatus(undefined), 1500);
  };
  return <>{treatment === "text" ? <Button variant="ghost" label={name} {...empty} data-copy-state={status} onClick={() => void copy()}>{label}</Button> : <IconButton glyph={status === "copied" ? "output.copied" : "output.copy"} label={label} tooltip={status === "copied" ? copiedLabel : label} {...empty} data-copy-state={status} onClick={() => void copy()} />}<span class="copy-button-status" role="status" aria-live="polite" aria-atomic="true">{status === "copied" ? copiedLabel : status === "failed" ? failedLabel : ""}</span></>;
}
