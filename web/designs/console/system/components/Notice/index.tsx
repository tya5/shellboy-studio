import type { ComponentChildren } from "preact";
import { Icon, type IconRole } from "../Icon";

/**
 * Says what happened and what to do, with the action in it. `banner` is the full-width application banner above
 * the header: a persistent condition in one sentence with at most one link, `wait` tone unless given.
 */
export function Notice({ tone, title, children, actions, banner, icon, treeAction, lane }: { tone?: "bad" | "wait" | "advisory" | undefined; title?: ComponentChildren; children?: ComponentChildren; actions?: ComponentChildren; banner?: boolean; icon?: IconRole; treeAction?: boolean; lane?: "section" | "tree" }) {
  const shown = banner ? tone ?? "wait" : tone;
  return (
    <div class={[(!lane || tone) && "notice", shown === "advisory" ? "notice-advisory" : shown ?? "", banner ? "notice-banner" : ""].filter(Boolean).join(" ")} data-section-slot={lane === "section" ? "continuation-lane" : undefined} data-tree-continuation={lane === "tree" || undefined} data-failed={lane && !!tone || undefined} role={lane && !tone ? (lane === "tree" ? "presentation" : undefined) : treeAction ? "presentation" : shown === "bad" && !banner ? "alert" : "status"}>
      {icon ? <Icon role={icon} size="small" /> : null}
      {(!lane || tone) && <div class="notice-text" data-section-slot={lane === "section" ? "continuation-lane" : undefined} data-tree-continuation={lane === "tree" || undefined} data-failed={lane && !!tone || undefined} role={lane && !tone ? (lane === "tree" ? "presentation" : undefined) : treeAction ? "alert" : undefined}>
        {title ? <strong>{title}</strong> : null}
        {children}
      </div>}
      {actions}
    </div>
  );
}
