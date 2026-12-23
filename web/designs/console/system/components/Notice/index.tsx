import type { ComponentChildren } from "preact";
import { Icon, type IconRole } from "../Icon";

/**
 * Says what happened and what to do, with the action in it. `banner` is the full-width application banner above
 * the header: a persistent condition in one sentence with at most one link, `wait` tone unless given.
 */
export function Notice({ tone, title, children, actions, banner, icon, label }: { tone?: "bad" | "wait" | "advisory" | undefined; /** The accessible name when the text alone does not say what it is about. */ label?: string; title?: ComponentChildren; children?: ComponentChildren; actions?: ComponentChildren; banner?: boolean; icon?: IconRole }) {
  const shown = banner ? tone ?? "wait" : tone;
  return (
    <div class={["notice", shown === "advisory" ? "notice-advisory" : shown ?? "", banner ? "notice-banner" : ""].filter(Boolean).join(" ")} role={shown === "bad" && !banner ? "alert" : "status"} aria-label={label}>
      {icon ? <Icon role={icon} size="small" /> : null}
      <div class="notice-text">
        {title ? <strong>{title}</strong> : null}
        {children}
      </div>
      {actions}
    </div>
  );
}
