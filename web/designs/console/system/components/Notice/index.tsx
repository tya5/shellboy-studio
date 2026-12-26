import type { ComponentChildren } from "preact";
import { Icon, type IconRole } from "../Icon";

/**
 * Says what happened and what to do, with the action in it. `banner` is the full-width application banner above
 * the header: a persistent condition in one sentence with at most one link, `wait` tone unless given.
 */
export function Notice({ tone, title, children, actions, banner, icon, treeAction }: { tone?: "bad" | "wait" | "advisory" | undefined; title?: ComponentChildren; children?: ComponentChildren; actions?: ComponentChildren; banner?: boolean; icon?: IconRole; treeAction?: boolean }) {
  const shown = banner ? tone ?? "wait" : tone;
  return (
    <div class={["notice", shown === "advisory" ? "notice-advisory" : shown ?? "", banner ? "notice-banner" : ""].filter(Boolean).join(" ")} role={treeAction ? "presentation" : shown === "bad" && !banner ? "alert" : "status"}>
      {icon ? <Icon role={icon} size="small" /> : null}
      <div class="notice-text" role={treeAction ? "alert" : undefined}>
        {title ? <strong>{title}</strong> : null}
        {children}
      </div>
      {actions}
    </div>
  );
}
