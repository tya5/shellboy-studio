import type { JSX, Ref } from "preact";
import { useId, useLayoutEffect, useState } from "preact/hooks";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { tabStops } from "../../focus";
import { Menu, type MenuEntry } from "../Menu";

type RowMenuOptions = { label: string; entries: MenuEntry[]; captureIntent?: boolean };
/** What RowMenuTrigger and RowMenu render from. Data and handlers only: see the render-lifetime pattern. */
type RowMenuControl = {
  label: string; triggerId: string; menuId: string; anchor: HTMLElement | null; returnFocusTo: HTMLElement | null; entries: MenuEntry[];
  openMethod: "pointer" | "keyboard"; pointerPosition: { x: number; y: number } | null;
  /** `trigger`: the menu's own button, when another control was pressed. */
  toggle(event: JSX.TargetedMouseEvent<HTMLButtonElement>, trigger?: HTMLButtonElement | null): void; close(): void; tabExit(backward: boolean): HTMLElement | undefined;
};
export type RowMenuState = { open: boolean; rowHandlers: JSX.HTMLAttributes<HTMLDivElement>; control?: RowMenuControl };

export function useRowMenu(options: RowMenuOptions | undefined): RowMenuState {
  const [open, setOpen] = useState(false);
  const [openMethod, setOpenMethod] = useState<"pointer" | "keyboard">("pointer");
  const [pointerPosition, setPointerPosition] = useState<{ x: number; y: number } | null>(null);
  const id = useId();
  const triggerId = `row-menu-trigger-${id}`;
  const menuId = `row-menu-${id}`;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [returnFocusTo, setReturnFocusTo] = useState<HTMLElement | null>(null);
  const [opening, setOpening] = useState<MenuEntry[]>();
  const available = options !== undefined;
  useLayoutEffect(() => { if (!available && open) setOpen(false); }, [available, open]);
  const show = (placement: HTMLElement, returnTo: HTMLElement | null) => {
    setOpening(options?.entries.flatMap(entry => {
      if ("capture" in entry && entry.capture) { const captured = entry.capture(); return captured ? [captured] : []; }
      return options.captureIntent ? [entry] : [];
    }));
    setAnchor(placement);
    setReturnFocusTo(returnTo);
    setOpen(true);
  };
  const rowHandlers: JSX.HTMLAttributes<HTMLDivElement> = options ? {
    onContextMenu: (event) => { event.preventDefault(); setOpenMethod("pointer"); setPointerPosition({ x: event.clientX, y: event.clientY }); show(event.currentTarget, document.activeElement as HTMLElement | null); },
    onKeyDown: (event) => { if (event.key === "ArrowDown" && !(event.target instanceof Element && event.target.matches('[role="treeitem"]'))) { event.preventDefault(); setOpenMethod("keyboard"); setPointerPosition(null); show(event.currentTarget, document.activeElement as HTMLElement | null); } },
  } : {};
  const tabExit = (backward: boolean) => {
    const row = anchor?.closest<HTMLElement>("[data-row-menu-owner]");
    if (!row?.isConnected) return;
    const scope = row.closest('dialog[open],[aria-modal="true"]') ?? row.ownerDocument.body;
    const direction = backward ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    const stops = tabStops(scope).filter(node => !row.contains(node) && !!(row.compareDocumentPosition(node) & direction));
    return backward ? stops.at(-1) : stops[0];
  };
  return {
    open,
    rowHandlers,
    control: options ? {
      label: options.label, triggerId, menuId, anchor, returnFocusTo, openMethod, pointerPosition, tabExit,
      entries: open && opening ? options.entries.flatMap(entry => {
        const old = opening.find(candidate => candidate.key === entry.key);
        if ("capture" in entry && entry.capture) return old ? [old] : [];
        return options.captureIntent && "establish" in entry ? [{ ...entry, establish: old && "establish" in old && old.establish ? old.establish : () => false }] : [entry];
      }) : options.entries,
      toggle: (event, trigger) => {
        if (open) setOpen(false);
        else { setOpenMethod(event.detail === 0 ? "keyboard" : "pointer"); setPointerPosition(null); const button = trigger ?? event.currentTarget; show(button, button); }
      },
      close: () => setOpen(false),
    } : undefined,
  };
}

/** The row's menu button; renders nothing when the row has no menu. */
export function RowMenuTrigger({ menu, buttonRef }: { menu: RowMenuState; buttonRef?: Ref<HTMLButtonElement> }) {
  const control = menu.control;
  return control ? <span class="row-menu-trigger"><Button variant="ghost" icon label={control.label} id={control.triggerId} {...(buttonRef && { buttonRef })} aria-controls={control.menuId} aria-haspopup="menu" aria-expanded={menu.open} onClick={control.toggle}><Icon role="row.menu" size="small" /></Button></span> : null;
}

/** The row's menu panel; Menu renders nothing while it is closed. */
export function RowMenu({ menu }: { menu: RowMenuState }) {
  const control = menu.control;
  return control ? <Menu open={menu.open} anchor={control.anchor} returnFocusTo={control.returnFocusTo} entries={control.entries} tabExit={control.tabExit} onClose={control.close} id={control.menuId} labelledBy={control.triggerId} openMethod={control.openMethod} pointerPosition={control.pointerPosition} /> : null;
}
