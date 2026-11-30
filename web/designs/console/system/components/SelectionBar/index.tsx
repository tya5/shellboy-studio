import type { ComponentChildren } from "preact";

/** What is chosen, and what can be done with it. Shown only while something is chosen. */
export function SelectionBar({ text, option, children, class: customClass, toolbar, separator }: { text: string; option?: { label: string; checked: boolean; onChange: (on: boolean) => void }; children: ComponentChildren; class?: string; toolbar?: boolean; separator?: boolean }) {
  return (
    <div class={`selbar ${toolbar ? "selbar-toolbar" : ""} ${customClass ?? ""}`.trim()} role="group" aria-label={text}>
      <span class="selbar-text">{text}</span>
      <div class="selbar-acts">
        {option ? (
          <label class="caption">
            <input type="checkbox" checked={option.checked} onChange={(e) => option.onChange(e.currentTarget.checked)} />
            {option.label}
          </label>
        ) : null}
        {children}
        {separator ? <span class="selbar-separator" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}
