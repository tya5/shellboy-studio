import type { ComponentChildren } from "preact";
import "./style.css";

/** An app in the list. */
export function AppCard({ title, name, note, href, disabled, onActivate }: { title: string; name: string; note: ComponentChildren; href: string; disabled?: boolean; onActivate?(opener: HTMLAnchorElement): void }) {
  return (
    <div class="card app-card">
      <h2><a class="app-card-title" href={disabled ? undefined : href} aria-disabled={disabled || undefined} role={disabled ? "link" : undefined} tabIndex={disabled ? 0 : undefined} onClick={event => {
        if (disabled || !onActivate || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        onActivate(event.currentTarget);
      }}>{title}</a></h2>
      {name.toLowerCase() !== title.toLowerCase() ? <div class="mono muted">{name}</div> : null}
      <p class="excerpt">{note}</p>
    </div>
  );
}
