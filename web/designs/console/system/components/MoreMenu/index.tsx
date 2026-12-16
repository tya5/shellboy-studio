import { useOverlayOwner } from "../OverlayHost";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";

/** The last phone tab: views that don't earn a tab of their own. */
export function MoreMenu({ label, items }: { label: string; items: { key: string; href: string; role: IconRole; label: string; current: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = `more-menu-${useId()}`;
  useEffect(() => {
    if (!open) return;
    const press = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
  }, [open]);
  const overlay = useOverlayOwner();
  useLayoutEffect(() => {
    if (!open || !root.current) return;
    return overlay?.register({ slot: root.current, close: () => setOpen(false), returnFocus: () => trigger.current });
  }, [open, overlay]);
  return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div class="more-tab" ref={root} onFocusOut={(event) => { if (!root.current?.contains(event.relatedTarget as Node)) setOpen(false); }}>
      <button ref={trigger} type="button" class="nav-item" aria-controls={panelId} aria-expanded={open} aria-current={items.some((item) => item.current) ? "page" : undefined} onClick={() => setOpen(!open)}>
        <Icon role="nav.more" />
        {label}
      </button>
      {open ? (
        <div id={panelId} class="more-panel">
          {items.map((item) => (
            <a key={item.key} class="nav-item" href={item.href} aria-current={item.current ? "page" : undefined} onClick={() => setOpen(false)}>
              <Icon role={item.role} />
              <span data-icon-label="">{item.label}</span>
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}
