import { useLayoutEffect } from "preact/hooks";
import type { MenuEntry } from "../Menu";
import { useRowMenu } from "../useRowMenu";
import "./style.css";

export function DetailActionMenu({ label, entries, getRetiredFocusTarget }: { label: string; entries: MenuEntry[]; getRetiredFocusTarget?: () => HTMLElement | null }) {
  const menu = useRowMenu(entries.length ? { label, entries } : undefined);
  useLayoutEffect(() => {
    if (entries.length || !menu.open) return;
    menu.close();
    if (document.activeElement === document.body) getRetiredFocusTarget?.()?.focus();
  }, [entries.length, menu.open]);
  if (!entries.length) return null;
  return <div data-row-menu-owner data-detail-action-menu onKeyDown={menu.rowHandlers.onKeyDown}>{menu.trigger}{menu.menu}</div>;
}
