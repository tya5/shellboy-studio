import type { ComponentChildren } from "preact";
import "./style.css";

export function CompactApp({ label, height, children }: { label: string; height: "compact" | "regular"; children: ComponentChildren }) {
  return <section class={`compact-app compact-app-${height}`} aria-label={label}>{children}</section>;
}
