import { Button } from "../Button";
import { Icon } from "../Icon";
import { StableValue } from "../StableValue";
import type { ComponentChildren, ComponentProps } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { DocumentTabList } from "../DocumentTabs";
import type { MenuEntry } from "../Menu";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";

type Documents = Omit<ComponentProps<typeof DocumentTabList>, "open" | "anchor" | "onClose">;

/** The menu and the list its first row opens end together: a header that changes between phone and desktop has another. */
function Overflow({ label, entries, documents }: { label: string; entries: MenuEntry[]; documents: Documents | undefined }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { if (!documents) setAnchor(null); }, [!documents]);
  const rows: MenuEntry[] = documents ? [{ key: "open-documents", icon: "document.openTabs", label: documents.label, modalHandoff: true,
    onSelect: (_opener, button) => setAnchor(button ?? null) }, ...entries] : entries;
  const menu = useRowMenu(rows.length ? { label, entries: rows } : undefined);
  return <><RowMenuTrigger menu={menu} /><RowMenu menu={menu} />
    {documents && <DocumentTabList {...documents} open={!!anchor} anchor={anchor} onClose={() => setAnchor(null)} />}</>;
}

export function ConversationHeader({ folder, title, status, settings, phone, phonePanelToggle, label, entries, documents, menuError, children }: {
  folder?: string; title?: ComponentChildren; menuError?: boolean; status?: ComponentChildren; settings?: { label: string; expanded: boolean; toggle(): void }; phone?: boolean; phonePanelToggle?: ComponentChildren; label: string; entries: MenuEntry[]; documents?: Documents | undefined; children?: ComponentChildren;
}) {
  const direct = !!settings && entries.length === 0 && !documents;
  const rows: MenuEntry[] = settings && phone && !direct ? [...entries, {
    key: "settings", icon: "settings.applicationPanel", label: settings.label, onSelect: settings.toggle,
  }] : entries;
  return <header class="top conversation-header" data-conversation-header data-menu-error={menuError || undefined}>
    {children}
    {title !== undefined && <div class="conversation-header-title" data-cap-lane>{folder ? <span class="conversation-header-folder">{folder} /</span> : null}<h1 class="conversation-header-name" tabIndex={-1}>{title}</h1><StableValue kind="status" className="conversation-header-status" value={status} /></div>}
    <div class="right">{settings && <span class="conversation-header-actions" data-settings-only={direct || undefined}>
      <Button variant="ghost" icon label={settings.label} aria-expanded={settings.expanded} data-settings-toggle onClick={settings.toggle}><Icon role="settings.applicationPanel" /></Button>
    </span>}{phonePanelToggle ? <span class="conversation-header-panel-toggle">{phonePanelToggle}</span> : null}<Overflow key={String(!!phone)} label={label} entries={rows} documents={documents} /></div>
  </header>;
}
