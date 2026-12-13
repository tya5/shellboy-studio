import { Component, type ComponentChildren, type JSX } from "preact";
import { useRowMenu } from "../useRowMenu";
import type { MenuEntry, MenuItem } from "../Menu";
import { Icon, type IconRole } from "../Icon";

type PanelRowBase = {
  readonly card?: boolean;
  readonly id: string;
  readonly title: string;
  /**
   * Noninteractive row metadata, shown after the title inside the row's selection button. It may hold a
   * component that updates on its own, such as an elapsed-time caption, without the row re-rendering;
   * it must not hold controls or links.
   */
  readonly subtitle?: ComponentChildren;
  /** When present, place the title above the metadata. The label can truncate before the subtitle. */
  readonly stacked?: boolean | { readonly label?: string };
  readonly command?: string | undefined;
  readonly icon?: IconRole;
  readonly waiting?: boolean;
  readonly menuLabel?: string;
  readonly error?: string;
  readonly feedback?: ComponentChildren;
  readonly disabled?: boolean;
  readonly pickerResult?: boolean;
  readonly onActivate?: () => void;
  readonly wrapTitle?: boolean;
  readonly triggerRef?: (button: HTMLButtonElement | null) => void;
  readonly onSelect: (opener: HTMLButtonElement) => void;
};
type PanelRow = PanelRowBase & (
  | { readonly navigation: true; readonly actions?: never; readonly afterActions?: never; readonly card?: never }
  | { readonly navigation?: false; readonly actions?: readonly { readonly key: string; readonly label: string; readonly icon: IconRole; readonly destructive?: boolean; readonly run?: MenuItem["onSelect"]; readonly href?: string; readonly disabled?: boolean; readonly disabledReason?: string }[]; readonly afterActions?: ComponentChildren }
);
type ThreadRow = {
  readonly sidebar?: boolean;
  readonly rowProps: Pick<JSX.HTMLAttributes<HTMLDivElement>, "class" | "style" | "draggable" | "onDragStart" | "onDragOver" | "onDragLeave" | "onDrop">;
  readonly menu?: { label: string; entries: MenuEntry[] };
  readonly afterActions?: ComponentChildren;
};

function ExistingListRow(props: (PanelRow | ThreadRow) & { readonly selected?: boolean; readonly children?: ComponentChildren }) {
  const panel = "onSelect" in props ? props : undefined;
  const thread = "rowProps" in props ? props : undefined;
  const entries: MenuEntry[] | undefined = panel?.actions?.map(action => ({ key: action.key, label: action.label, icon: action.icon, destructive: action.destructive, disabled: action.disabled, disabledReason: action.disabledReason, onSelect: action.run, href: action.href }));
  const options = thread?.menu ?? (panel && entries?.length ? { label: panel.menuLabel ?? `Actions for ${panel.title}`, entries } : undefined);
  const menu = useRowMenu(options);
  const root = thread?.rowProps;
  const subtitle = panel?.subtitle ? <span class="panel-list-subtitle">{panel.subtitle}</span> : null;
  return <><div {...root} class={root?.class ? `list-row ${root.class}` : "list-row"} data-row-menu-owner="" data-thread-row={thread ? true : undefined} data-sidebar-row={thread?.sidebar || undefined} data-panel-row-id={panel?.id} data-panel-row-navigation={panel?.navigation || undefined} data-card-row={panel?.card || undefined} data-panel-row-stacked={!!panel?.stacked || undefined} data-waiting={panel?.waiting || undefined} data-row-selected={props.selected || undefined} data-menu-open={menu.open || undefined} aria-current={panel && props.selected ? "true" : undefined} {...menu.rowHandlers}>
    {panel ? <button ref={panel.triggerRef} data-panel-row-trigger="" class="panel-list-main" type="button" onClick={event => { if (!panel.pickerResult || panel.onActivate || event.detail < 2) panel.onSelect(event.currentTarget); }} disabled={panel.disabled} data-wrap-title={panel.wrapTitle || undefined} data-picker-result={panel.pickerResult || panel.onActivate || undefined} onDblClick={panel.onActivate} onKeyDown={event => { if (panel.onActivate && event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); panel.onActivate(); } }}>{panel.icon ? <Icon role={panel.icon} size="small" /> : null}{panel.command ? <span class="panel-list-copy"><span class="panel-list-title">{panel.title}</span><span class="panel-list-title mono muted caption">{panel.command}</span></span> : <span class="panel-list-title" data-row-title="" data-icon-label={panel.icon && !panel.stacked ? "" : undefined}>{panel.title}</span>}{panel.stacked ? <span class={typeof panel.stacked === "object" ? "panel-list-facts panel-list-request-facts" : "panel-list-facts"}>{typeof panel.stacked === "object" && panel.stacked.label ? <><span class="panel-list-party">{panel.stacked.label}</span>{subtitle ? <span aria-hidden="true">·</span> : null}</> : null}{subtitle}{props.children}</span> : <>{subtitle}{props.children}</>}{panel.navigation ? <span class="panel-list-chevron"><Icon role="list.openDetail" size="small" /></span> : null}</button> : props.children}
    {options ? <span class="list-row-action" data-row-action="">{menu.trigger}</span> : null}
    {panel && props.afterActions ? <ActionSlot>{props.afterActions}</ActionSlot> : props.afterActions}{menu.menu}
  </div>{panel?.error ? <div role="alert">{panel.error}</div> : null}{panel?.feedback ? <div class="list-row-feedback">{panel.feedback}</div> : null}</>;
}


/**
 * The panel row's visible action slot. When an owner update removes the action while that action
 * is the active element, focus moves to the row's selection button; otherwise nothing moves.
 * Unmount runs before Preact removes the DOM, so the check sees the action still in place.
 */
class ActionSlot extends Component<{ children: ComponentChildren }> {
  override componentWillUnmount() {
    const action = this.base as Element | null | undefined;
    const active = document.activeElement;
    if (action && active && (action === active || action.contains(active))) action.closest(".list-row")?.querySelector<HTMLButtonElement>(".panel-list-main")?.focus();
  }
  render() {
    return this.props.children;
  }
}

export function ListRow(props: Parameters<typeof ExistingListRow>[0] | Parameters<typeof MarkedRow>[0]) {
  return "leading" in props ? <MarkedRow {...props} /> : <ExistingListRow {...props} />;
}

function MarkedRow({ id, title, meta, leading, secondary, href, onSelect, onNavigate }: {
  id: string; title: string; meta?: ComponentChildren; leading: ComponentChildren; secondary?: ComponentChildren;
  href?: string; onNavigate?: () => void; onSelect?: (opener: HTMLButtonElement) => void;
}) {
  const content = <><span class="marked-list-mark">{leading}</span><span class="marked-list-copy"><span class="marked-list-title">{title}</span>{meta ? <span class="marked-list-meta">{meta}</span> : null}</span>{href || onSelect ? <Icon role="list.openDetail" size="small" /> : null}</>;
  return <div class="marked-list-row" data-panel-row-id={id}>
    {href ? <a class="marked-list-target" href={href} onClick={e => {
      if (!onNavigate || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onNavigate();
    }} data-panel-row-trigger>{content}</a>
      : onSelect ? <button class="marked-list-target" type="button" data-panel-row-trigger onClick={e => onSelect(e.currentTarget)}>{content}</button>
        : <div class="marked-list-target">{content}</div>}
    {secondary ? <span class="marked-list-action">{secondary}</span> : null}
  </div>;
}
