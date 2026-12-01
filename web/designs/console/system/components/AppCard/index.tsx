import type { ComponentChildren } from "preact";
import "./style.css";

/** An app in the list. */
export function AppCard({ title, name, note, href, children }: { title: string; name: string; note: ComponentChildren; href: string; children?: ComponentChildren }) {
  return (
    <div class="card app-card">
      <h2><a class="app-card-title" href={href}>{title}</a></h2>
      {children}
      {name.toLowerCase() !== title.toLowerCase() ? <div class="mono muted">{name}</div> : null}
      <p class="excerpt">{note}</p>
    </div>
  );
}
