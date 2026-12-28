import { Button } from "../Button";
import { Icon } from "../Icon";
import { StableValue } from "../StableValue";
import type { ComponentChildren } from "preact";
import type { MenuEntry } from "../Menu";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";

export function ConversationHeader({ folder, title, status, settings, phone, phonePanelToggle, label, entries, children }: {
  folder?: string; title: ComponentChildren; status?: ComponentChildren; settings?: { label: string; expanded: boolean; toggle(): void }; phone?: boolean; phonePanelToggle?: ComponentChildren; label: string; entries: MenuEntry[]; children?: ComponentChildren;
}) {
  const direct = !!settings && entries.length === 0;
  const menu = useRowMenu(entries.length ? { label, entries: settings && phone ? [...entries, {
    key: "settings", icon: "settings.applicationPanel", label: settings.label, onSelect: settings.toggle,
  }] : entries } : undefined);
  return <header class="top conversation-header" data-conversation-header>
    {children}
    <div class="conversation-header-title" data-cap-lane>{folder ? <span class="conversation-header-folder">{folder} /</span> : null}<h1 class="conversation-header-name" tabIndex={-1}>{title}</h1><StableValue kind="status" className="conversation-header-status" value={status} /></div>
    <div class="right">{settings && <span class="conversation-header-actions" data-settings-only={direct || undefined}>
      <Button variant="ghost" icon label={settings.label} aria-expanded={settings.expanded} data-settings-toggle onClick={settings.toggle}><Icon role="settings.applicationPanel" /></Button>
    </span>}{phonePanelToggle ? <span class="conversation-header-panel-toggle">{phonePanelToggle}</span> : null}<RowMenuTrigger menu={menu} /><RowMenu menu={menu} /></div>
  </header>;
}
