import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

export function Stat({ label, value, pending, note }: { label: string; note?: ComponentChildren } & ({ value: ComponentChildren; pending?: never } | { value?: never; pending: string })) {
  const labelId = useId();
  return (
    <div class="stat-root" role="group" aria-labelledby={labelId} aria-busy={pending !== undefined ? true : undefined}>
      <div class="stat-label" id={labelId}>{label}</div>
      <div class="stat-value">{pending === undefined ? value : <span class="caption muted">{pending}</span>}</div>
      {note ? <div class="stat-note">{note}</div> : null}
    </div>
  );
}
