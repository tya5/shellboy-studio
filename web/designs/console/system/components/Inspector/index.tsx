import type { ComponentChildren } from "preact";

export function Inspector({ children }: { children: ComponentChildren }) {
  return <div class="thread-inspector">{children}</div>;
}
