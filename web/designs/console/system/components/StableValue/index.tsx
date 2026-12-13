import type { ComponentChildren } from "preact";
import "./style.css";

export function StableValue({ kind, value, className }: { kind: "count" | "status" | "elapsed"; value?: ComponentChildren; className?: string }) {
  return <span data-stable-value={kind} class={className} title={typeof value === "string" ? value : undefined}>{value}</span>;
}
