import { isImeKeydown } from "../../../../../ui-core/src";
import { focusByPrefix } from "../../typeahead";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { ComponentChildren, ComponentProps } from "preact";
import { Popover } from "../Popover";
import { Button } from "../Button";
import { Icon, type IconRole } from "../Icon";
import { HELD, UNAVAILABLE } from "../../connection-status";
import { PathText } from "../LocationPath";

/** `path`: a path that appears in `label`; the row shortens that part from its start when it is too narrow (Studio issue 643). */
type Item = { key: string; label: string; path?: string; capture?: () => MenuItem | undefined; onSelect?: (focusReturn: HTMLElement | null, placementAnchor: HTMLElement | null) => void; destructive?: boolean; establish?: (opener: HTMLElement | null) => boolean; focusAfterSelect?: (opener: HTMLElement | null) => void; modalHandoff?: boolean; disabled?: boolean; disabledReason?: string; keepOpen?: boolean };
export type ActionMenuItem = Item & { icon: IconRole; checked?: never; href?: string };
export type MenuItem = ActionMenuItem | (Item & { checked: boolean; icon?: never; href?: never });
export type MenuEntry = MenuItem | { key: string; separator: true };

/**
 * A menu-sized row outside a menu. With `option` it is one choice of a listbox whose search field keeps the focus:
 * `checked` marks the saved choice in the trailing slot, `active` the row the arrow keys reached. Otherwise it is an action.
 */
export function MenuRow({ label, detail, name, icon, option, blocked, reason, onClick }: { label: string; detail?: string | undefined; name?: string; icon?: IconRole; option?: { id: string; checked: boolean; active: boolean }; blocked?: boolean; reason?: string | undefined; onClick: () => void }) {
  const spoken = name && detail ? `${name}, ${detail}` : name;
  return <Button variant="plain" class={`menu-item menu-row${option?.active ? " menu-row-active" : ""}`} {...(option ? { id: option.id, role: "option", tabIndex: -1, "aria-selected": option.checked } : {})} state={blocked ? HELD : undefined} label={blocked && reason ? `${spoken ?? label}: ${reason}` : spoken} onClick={onClick}>
    {icon && <span class="menu-item-icon"><Icon role={icon} size="menu" /></span>}
    <span class="menu-row-label" data-icon-label="">{label}</span>
    {detail && <span class="menu-row-detail">{detail}</span>}
    {option && <span class="menu-item-icon">{option.checked && <Icon role="menu.checked" size="menu" />}</span>}
  </Button>;
}

export const isMenuOpenKey = (key: string): boolean => key === "ArrowDown" || key === "Enter" || key === " ";

function pathLabel(label: string, path: string) {
  const at = label.lastIndexOf(path);
  return <span class="menu-item-path-row"><span>{label.slice(0, at)}</span><PathText path={path} /><span>{label.slice(at + path.length)}</span></span>;
}

function isSeparator(entry: MenuEntry): entry is { key: string; separator: true } { return "separator" in entry; }

/** Shared menu surface for a compound list with its own row actions. */
export function MenuSurface({ className, ...props }: ComponentProps<typeof Popover>) {
  return <Popover {...props} className={className ? `menu-popover ${className}` : "menu-popover"} />;
}

export function Menu({ open, anchor, returnFocusTo, entries, onClose, tabExit, id, labelledBy, openMethod = "pointer", pointerPosition }: { open: boolean; anchor: HTMLElement | null; returnFocusTo?: HTMLElement | null; entries: MenuEntry[]; onClose: () => void; tabExit?: (backward: boolean) => HTMLElement | undefined; id: string; labelledBy: string; openMethod?: "pointer" | "keyboard"; pointerPosition?: { x: number; y: number } | null; children?: ComponentChildren }) {
  const menu = useRef<HTMLDivElement>(null);
  /** A command that opens an editor closes the menu with no return target, so the focus goes nowhere ahead of the editor. */
  const handedOff = useRef(false);
  useLayoutEffect(() => { if (!open) handedOff.current = false; }, [open]);
  const typeahead = useRef({ value: "", at: 0 });
  useEffect(() => {
    typeahead.current = { value: "", at: 0 };
    if (open) queueMicrotask(() => (openMethod === "keyboard" ? items()[0] : menu.current)?.focus());
  }, [open, openMethod]);
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"],[role="menuitemcheckbox"]') ?? [])];
  const focused = useRef<{ node: HTMLElement; index: number }>();
  useLayoutEffect(() => {
    if (!open) { focused.current = undefined; return; }
    const claim = focused.current;
    if (claim && !menu.current?.contains(claim.node) && document.activeElement === document.body) {
      const list = items();
      (list[Math.min(claim.index, list.length - 1)] ?? menu.current)?.focus();
    } else if (claim && menu.current?.contains(claim.node)) {
      claim.index = items().indexOf(claim.node);
    }
  });
  const move = (delta: number) => { const list = items(); const index = list.indexOf(document.activeElement as HTMLElement); const target = index < 0 ? (delta < 0 ? list.length - 1 : 0) : Math.max(0, Math.min(list.length - 1, index + delta)); list[target]?.focus(); };
  const typeTo = (key: string) => {
    const list = items();
    focusByPrefix(typeahead.current, key, list, list.indexOf(document.activeElement as HTMLElement));
  };
  // Closed menus build no panel or entries (Radix unmounts closed content); hooks above keep focus state, and the closed
  // surface hands its layer's owner the return target of this close. It is the same surface: one that unmounted would retire
  // its layer with the focus still inside, and the owner would leave it there to be lost.
  if (!open) return <MenuSurface open={false} anchor={anchor} returnFocusTo={handedOff.current ? null : returnFocusTo} onClose={onClose}>{null}</MenuSurface>;
  const available = entries.filter((entry) => isSeparator(entry) || !entry.disabled || (!entry.href && !!entry.disabledReason));
  const lead = (entry: MenuItem) => <span class="menu-item-icon">{entry.checked === undefined ? <Icon role={entry.icon} size="menu" /> : entry.checked ? <Icon role="menu.checked" size="menu" /> : null}</span>;
  return <MenuSurface open={open} anchor={anchor} returnFocusTo={returnFocusTo} onClose={onClose} pointerPosition={pointerPosition}>
    <div ref={menu} id={id} role="menu" aria-labelledby={labelledBy} tabIndex={-1} onFocusIn={event => {
      const node = event.target as HTMLElement;
      const index = items().indexOf(node);
      focused.current = index < 0 ? undefined : { node, index };
    }} onKeyDown={(event) => {
      if (event.defaultPrevented || isImeKeydown(event)) return;
      if (event.key === "Tab" && tabExit) {
        const next = tabExit(event.shiftKey);
        if (next) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          next.focus();
        }
      }
      else if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
      else if (event.key === "Home" || event.key === "PageUp") { event.preventDefault(); items()[0]?.focus(); }
      else if (event.key === "End" || event.key === "PageDown") { event.preventDefault(); items().at(-1)?.focus(); }
      else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (document.activeElement as HTMLElement)?.click(); }
      else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        typeTo(event.key);
      }
    }}>
      {available.map(entry => {
        if (isSeparator(entry)) return <div key={entry.key} class="menu-separator" role="separator" />;
        const className = entry.destructive ? "menu-item menu-item-destructive" : "menu-item";
        const content = <>{lead(entry)}<span data-icon-label="">{entry.path ? pathLabel(entry.label, entry.path) : entry.label}</span></>;
        const close = () => { onClose(); document.getElementById(labelledBy)?.focus(); };
        if (entry.href) return <a key={entry.key} role="menuitem" tabIndex={-1} class={className} href={entry.href} onClick={close}>{content}</a>;
        const role = entry.checked === undefined ? "menuitem" : "menuitemcheckbox";
        const select = () => {
          if (entry.establish && !entry.establish(returnFocusTo ?? anchor)) return;
          if (entry.modalHandoff) { handedOff.current = true; onClose(); }
          entry.onSelect?.(returnFocusTo ?? anchor, anchor);
          if (!entry.keepOpen && !entry.modalHandoff) {
            if (entry.focusAfterSelect) { onClose(); entry.focusAfterSelect(returnFocusTo ?? anchor); }
            else close();
          }
        };
        return <Button key={entry.key} variant="plain" role={role} aria-checked={entry.checked} tabIndex={-1} label={entry.label} class={className} state={entry.disabled && !entry.disabledReason ? UNAVAILABLE : undefined} reason={entry.disabled ? entry.disabledReason : undefined} reasonSlot onClick={select}>{content}</Button>;
      })}
    </div>
  </MenuSurface>;
}
