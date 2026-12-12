import type { ComponentChildren } from "preact";
import "./style.css";

export function CompactApp({ label, height, hidden, children }: { label: string; height: "compact" | "regular"; hidden?: boolean; children: ComponentChildren }) {
  return <section class={`compact-app compact-app-${height}`} hidden={hidden} aria-label={label}>{children}</section>;
}
