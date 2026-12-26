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
      {(!lane || tone) && <div class="notice-text" role={treeAction ? "alert" : undefined}>
        {title ? <strong>{title}</strong> : null}
        {children}
      </div>}
      {actions}
    </div>
  );
}

/** Keep related compact actions together when they move below the Notice text. */
export function NoticeActions({ children }: { children: ComponentChildren }) {
  return <div class="notice-actions">{children}</div>;
}

/** An in-flow Notice between adjacent page blocks, where the parent is not a spaced column. */
export function NoticeBetweenBlocks(props: Parameters<typeof Notice>[0]) {
  return <div class="notice-between-blocks"><Notice {...props} /></div>;
}
