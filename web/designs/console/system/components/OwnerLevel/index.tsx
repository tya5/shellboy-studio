import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { Button } from "../Button";
import { Icon } from "../Icon";

/** One owner's level above its sidebar bands, shown only while another owner is enrolled (Studio issue 600). */
export function OwnerLevel({ name, fold, children }: { name: string; fold: { open: boolean; show: string; hide: string; onToggle: () => void }; children?: ComponentChildren }) {
  const actionId = useId();
  return <section class="owner-level" aria-label={name}>
    <Button variant="ghost" class="owner-level-toggle" aria-expanded={fold.open} aria-describedby={actionId} onClick={fold.onToggle}>
      <span class="owner-level-chevron"><Icon role={fold.open ? "group.collapse" : "group.expand"} size="small" /></span>
      <span class="owner-level-name">{name}</span>
      <span id={actionId} hidden>{fold.open ? fold.hide : fold.show}</span>
    </Button>
    {fold.open ? <div class="owner-level-body">{children}</div> : null}
  </section>;
}
