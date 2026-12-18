import { StableValue } from "../StableValue";
import type { ComponentChildren } from "preact";
import type { MenuEntry } from "../Menu";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";

export function ConversationHeader({ folder, title, status, actions, phonePanelToggle, label, entries, children }: {
  folder?: string; title: ComponentChildren; status?: ComponentChildren; actions?: ComponentChildren; phonePanelToggle?: ComponentChildren; label: string; entries: MenuEntry[]; children?: ComponentChildren;
}) {
  const menu = useRowMenu(entries.length ? { label, entries } : undefined);
  return <header class="top conversation-header" data-conversation-header>
    {children}
    <div class="conversation-header-title" data-cap-lane>{folder ? <span class="conversation-header-folder">{folder} /</span> : null}<span class="conversation-header-name">{title}</span><StableValue kind="status" className="conversation-header-status" value={status} /></div>
    <div class="right"><span class="conversation-header-actions">{actions}</span>{phonePanelToggle ? <span class="conversation-header-panel-toggle">{phonePanelToggle}</span> : null}<RowMenuTrigger menu={menu} /><RowMenu menu={menu} /></div>
  </header>;
}
