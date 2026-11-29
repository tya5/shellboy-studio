import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

export function Stat({ label, value, note }: { label: string; value: ComponentChildren; note?: ComponentChildren }) {
  const labelId = useId();
  return (
    <div class="stat-root" role="group" aria-labelledby={labelId}>
      <div class="stat-label" id={labelId}>{label}</div>
      <div class="stat-value">{value}</div>
      {note ? <div class="stat-note">{note}</div> : null}
    </div>
  );
}
