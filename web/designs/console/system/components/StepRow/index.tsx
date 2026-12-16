import type { ComponentChildren } from "preact";
import { Icon, type IconRole } from "../Icon";

export function StepRow({ open, command, status, duration, exit, onToggle, children, anchorKey, role = "work.execution" }: { open: boolean; command: string; role?: IconRole; anchorKey?: string; status: ComponentChildren; duration?: string | undefined; exit?: string | undefined; onToggle: (open: boolean) => void; children: ComponentChildren }) {
  return (
    <details data-scroll-key={anchorKey} class="step" open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <Icon role={role} />
        <span class="cmd" data-icon-label="">{command}</span>
        {status}
        <span class="meta">
          {duration ? <span class="mono">{duration}</span> : null}
          {exit ? <span class="mono">{exit}</span> : null}
        </span>
      </summary>
      {open ? children : null}
    </details>
  );
}
