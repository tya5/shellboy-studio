import type { ComponentChildren } from "preact";

export function MetricRow({ label, value }: { label: string; value: ComponentChildren }) {
  return <div class="metric-row"><span>{label}</span><strong>{value}</strong></div>;
}
