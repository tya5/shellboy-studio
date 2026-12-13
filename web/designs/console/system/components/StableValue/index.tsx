import type { ComponentChildren } from "preact";
import "./style.css";

export function StableValue({ kind, value, className }: { kind: "count" | "status" | "elapsed"; value?: ComponentChildren; className?: string }) {
  return <span data-stable-value={kind} class={className} title={typeof value === "string" ? value : undefined}>{value}</span>;
}

/** Compact badges keep exact single digits and lower bounds; larger totals use 9+. */
export function cappedBadgeCount(count: number | `${number}+` | undefined): string | undefined {
  return count ? Number.parseInt(String(count), 10) >= 10 ? "9+" : String(count) : undefined;
}

export function CountBadge({ count, className = "count" }: { count: number | `${number}+` | undefined; className?: string }) {
  const text = cappedBadgeCount(count);
  return text ? <span class={className} data-count-badge="" title={String(count)}>{text}</span> : null;
}
