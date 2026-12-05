import { SchedulerContext } from "../../scheduler-context";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { IconButton } from "../Button";

export function CopyButton({ text, label, copiedLabel, failedLabel, emptyReason }: { text: string; label: string; copiedLabel: string; failedLabel?: string; emptyReason?: string }) {
  const scheduler = useContext(SchedulerContext);
  const [status, setStatus] = useState<"copied" | "failed">();
  const attempt = useRef(0);
  const timer = useRef<() => void>();
  useEffect(() => () => { attempt.current++; timer.current?.(); }, []);
  const copy = async () => {
    const id = ++attempt.current;
    timer.current?.();
    setStatus(undefined);
    try {
      await navigator.clipboard.writeText(text);
      if (id !== attempt.current) return;
      setStatus("copied");
    } catch {
      if (id !== attempt.current) return;
      setStatus("failed");
    }
    timer.current = scheduler.timeout(() => setStatus(undefined), 1500);
  };
  return <><IconButton glyph={status === "copied" ? "output.copied" : "output.copy"} label={label} tooltip={status === "copied" ? copiedLabel : label} disabled={!text} disabledReason={emptyReason} data-copy-state={status} onClick={() => void copy()} /><span class="copy-button-status" role="status" aria-live="polite" aria-atomic="true">{status === "copied" ? copiedLabel : status === "failed" ? failedLabel : ""}</span></>;
}
