import type { ComponentChildren } from "preact";

/** What is chosen, and what can be done with it. Shown only while something is chosen. */
export function SelectionBar({ text, children }: { text: string; children: ComponentChildren }) {
  return (
    <div class="selbar" role="group" aria-label={text}>
      <span class="selbar-text">{text}</span>
      <div class="selbar-acts">{children}</div>
    </div>
  );
}
