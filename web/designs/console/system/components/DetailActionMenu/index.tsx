import type { MenuEntry } from "../Menu";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";
import "./style.css";

export function DetailActionMenu({ label, entries, captureIntent = false }: { label: string; entries: MenuEntry[]; captureIntent?: boolean }) {
  const menu = useRowMenu(entries.length ? { label, entries, captureIntent } : undefined);
  if (!entries.length) return null;
  return <div data-row-menu-owner data-detail-action-menu onKeyDown={menu.rowHandlers.onKeyDown}><RowMenuTrigger menu={menu} /><RowMenu menu={menu} /></div>;
}
