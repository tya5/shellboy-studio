import { Component, type ComponentChildren, type JSX } from "preact";
import { CompactCountBadge, type CountFact } from "../StableValue";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";
import type { MenuEntry, MenuItem } from "../Menu";
import { ExecutionLine, type ExecutionLineProps } from "../WorkElementRow";
import { Icon, type IconRole } from "../Icon";
import { TooltipBubble, truncatedText, useTooltip } from "../Tooltip";
import type { ControlState } from "../../connection-status";

export type RowTarget =
  | { kind: "link"; href: string; onNavigate?: () => void }
  /** `state`: a navigation row that starts an action keeps its place blocked like a Button: focusable, `aria-disabled`, its reason named (Studio issue 671). */
  | { kind: "button"; onSelect: (opener: HTMLButtonElement) => void; disabled?: boolean; triggerRef?: (button: HTMLButtonElement | null) => void; state?: ControlState }
  /** One option of a single-choice list: the row's `selected` is its pressed state, shown by a check, never a chevron. */
  | { kind: "choice"; onSelect: () => void; disabled?: boolean }
  | { kind: "read-only" };

/** The row's own selection checkbox: native checkbox semantics, labelled by the row's item. */
export type RowCheckboxProps = { label: string; checked: boolean; disabled?: boolean; disabledDescriptionId?: string; onToggle: () => void };
export function RowCheckbox({ label, checked, disabled, disabledDescriptionId, onToggle, id }: RowCheckboxProps & { id?: string }) {
  const description = disabled ? disabledDescriptionId : undefined;
  return <label class="tcheck"><input id={id} type="checkbox" aria-label={label} checked={checked} disabled={disabled && !description}
    aria-disabled={description ? true : undefined} aria-describedby={description}
    onClick={description ? event => event.preventDefault() : undefined} onChange={disabled ? undefined : onToggle} /></label>;
}

export const readOnlyRow: RowTarget = { kind: "read-only" };
export function rowButton(onSelect: (opener: HTMLButtonElement) => void, disabled?: boolean, triggerRef?: (button: HTMLButtonElement | null) => void, state?: ControlState): RowTarget {
  return { kind: "button", onSelect, disabled, triggerRef, state };
}
export function rowChoice(onSelect: () => void, disabled?: boolean): RowTarget {
  return { kind: "choice", onSelect, disabled };
}

type PanelRowBase = {
  readonly target: RowTarget;
  readonly leading?: ComponentChildren;
  /** A selection checkbox in its own leading column, a sibling of the row target. */
  readonly check?: RowCheckboxProps;
  /** Supporting text under the title that wraps instead of truncating. */
  readonly description?: string;
  readonly trailingValue?: ComponentChildren;
  readonly execution?: ExecutionLineProps;
  readonly meta?: ComponentChildren;

  readonly card?: boolean;
  readonly id: string;
  readonly settingId?: string;
  readonly sectionFamily?: "list";
  readonly titleLane?: "pending-input";
  readonly storage?: { readonly size: ComponentChildren; readonly title?: ComponentChildren; readonly depth?: 1 | 2 | 3; readonly fact?: ComponentChildren };
  /** Noninteractive holder fact, before the separate subtitle and action. */
  readonly holder?: ComponentChildren;
  readonly title: string;
  /**
   * Noninteractive row metadata, shown after the title inside the row's selection button. It may hold a
   * component that updates on its own, such as an elapsed-time caption, without the row re-rendering;
   * it must not hold controls or links.
   */
  readonly subtitle?: ComponentChildren;
  readonly facts?: { readonly left?: ComponentChildren; readonly right?: { readonly kind: "full-timestamp"; readonly iso: string; readonly label: string } | { readonly kind: "value"; readonly content: ComponentChildren }; readonly status?: { readonly label?: string } };
  /** When present, place the title above the metadata. The label can truncate before the subtitle. */
  readonly stacked?: boolean | { readonly label?: string };
  readonly command?: string | undefined;
  readonly icon?: IconRole;
  readonly waiting?: boolean;
  readonly endCount?: { readonly count: CountFact; readonly label: string };
  readonly menuLabel?: string;
  readonly error?: string;
  readonly feedback?: ComponentChildren;
  readonly wrapTitle?: boolean;
};
type PanelRow = PanelRowBase & { readonly selected?: boolean; readonly children?: ComponentChildren } & (
  | { readonly navigation: true; readonly actions?: never; readonly afterActions?: never; readonly card?: never }
  | { readonly navigation?: false; readonly actions?: readonly { readonly key: string; readonly label: string; readonly icon: IconRole; readonly destructive?: boolean; readonly modalHandoff?: boolean; readonly run?: MenuItem["onSelect"]; readonly href?: string; readonly disabled?: boolean; readonly disabledReason?: string }[]; readonly afterActions?: ComponentChildren }
);
type ThreadRow = {
  readonly sidebar?: boolean;
  readonly rowProps: Pick<JSX.HTMLAttributes<HTMLDivElement>, "class" | "style" | "draggable" | "onDragStart" | "onDragOver" | "onDragLeave" | "onDrop">;
  readonly menu?: { label: string; entries: MenuEntry[] };
  readonly afterActions?: ComponentChildren;
};

export function ThreadListRow({ rowProps, sidebar, menu: options, afterActions, selected, children }: ThreadRow & { selected?: boolean; children?: ComponentChildren }) {
  const menu = useRowMenu(options);
  return <div {...rowProps} class={rowProps.class ? `list-row ${rowProps.class}` : "list-row"} data-row-menu-owner="" data-thread-row
    data-sidebar-row={sidebar || undefined} data-row-selected={selected || undefined} data-menu-open={menu.open || undefined} {...menu.rowHandlers}>
    {children}{sidebar || options ? <span class="list-row-action" data-row-action="" aria-hidden={options ? undefined : true}>{options ? <RowMenuTrigger menu={menu} /> : null}</span> : null}{afterActions}<RowMenu menu={menu} />
  </div>;
}

export function ListRow(props: PanelRow) {
  return <Row {...props} />;
}

function Row({ check, description, target, execution, trailingValue, storage, leading, meta, icon, subtitle, facts, holder, stacked, command, title, id, settingId, sectionFamily, titleLane, navigation, card, waiting, selected, endCount,
  actions, menuLabel, afterActions, wrapTitle, children, error, feedback }: PanelRow) {
  const entries: MenuEntry[] | undefined = actions?.map(action => ({ key: action.key, label: action.label, icon: action.icon, destructive: action.destructive, modalHandoff: action.modalHandoff,
    disabled: action.disabled, disabledReason: action.disabledReason, onSelect: action.run, href: action.href }));
  const options = entries?.length ? { label: menuLabel ?? `Actions for ${title}`, entries } : undefined;
  const menu = useRowMenu(options);
  const tip = useTooltip({ measure: truncatedText });
  const checkId = useId();
  // A checked row without its own target selects from its whole main part: that part is the checkbox's native label.
  const selects = !!check && target.kind === "read-only";
  const marked = leading !== undefined;
  const leadingSlot = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (sectionFamily !== "list") return;
    const glyph = leadingSlot.current?.querySelector<SVGSVGElement>(":scope > svg");
    if (!glyph?.getBBox || !glyph.viewBox.baseVal.width) return;
    // Remove the artwork's own inline inset without moving the first track or its title.
    const view = glyph.viewBox.baseVal;
    const stroke = parseFloat(getComputedStyle(glyph).strokeWidth) || 0;
    glyph.style.translate = `${(view.x - glyph.getBBox().x + stroke / 2) / view.width * 100}% 0`;
  }, [sectionFamily, leading]);
  const choice = target.kind === "choice";
  const pendingInput = titleLane === "pending-input";
  const line = facts && (facts.left != null || facts.right != null) ? <span class="panel-list-secondary-line" data-section-slot="line2" data-row-timestamp={facts.right?.kind === "full-timestamp" || undefined}>
    {facts.left != null && <span class="panel-list-fact-left" data-truncatable="">{facts.left}</span>}
    {facts.right && <span class="panel-list-fact-right" data-truncatable="">{facts.right.kind === "full-timestamp"
      ? <time dateTime={facts.right.iso}>{facts.right.label}</time> : facts.right.content}</span>}
  </span> : null;
  const status = facts?.status ? <span class="panel-list-secondary-status" data-section-slot="value" data-truncatable="">{facts.status.label}</span> : null;
  const hasFacts = !!holder || !!subtitle || !!line || !!status || !!children;
  const sub = subtitle || line ? <span class="panel-list-subtitle" data-truncatable={subtitle ? "" : undefined}>{subtitle ?? line}</span> : null;
  const titleLine = <span class="panel-list-title" data-truncatable="" data-row-title data-icon-label={icon && !stacked ? "" : undefined}>{storage?.title ?? title}</span>;
  const primary = execution ? <><ExecutionLine {...execution} statusWord={false} />{target.kind !== "read-only" && !options && <span class="panel-list-chevron"><Icon role="list.openDetail" size="small" /></span>}</> : <>{leading !== undefined ? <span class="panel-list-leading" ref={leadingSlot}>{leading}</span> : icon ? <Icon role={icon} size="small" /> : null}
    {description !== undefined ? <>{titleLine}<span class="panel-list-description">{description}</span></> : command || meta ? <span class="panel-list-copy">{titleLine}
      {command ? <span class="panel-list-title mono muted caption" data-truncatable="">{command}</span> : null}
      {meta ? <span class="panel-list-meta">{meta}</span> : null}</span> : titleLine}
    {stacked ? (!pendingInput || hasFacts) && <span class={typeof stacked === "object" ? "panel-list-facts panel-list-request-facts" : "panel-list-facts"}>
      {typeof stacked === "object" && stacked.label ? <><span class="panel-list-party" data-truncatable="">{stacked.label}</span>{sub ? <span aria-hidden="true">·</span> : null}</> : null}
      {holder && <span class="panel-list-holder" data-section-slot="holder">{holder}</span>}{sub}{status}{children}</span> : <>{sub}{children}</>}
    {trailingValue && <span class="panel-list-value" data-section-slot="value" data-truncatable="">{trailingValue}</span>}
    {storage ? <><span class="panel-storage-size" data-storage-size=""><span>{storage.size}</span></span><span class="panel-storage-disclosure" data-storage-disclosure="" aria-hidden="true">{target.kind !== "read-only" && <Icon role="list.openDetail" size="small" />}</span>{storage.fact && <span class="panel-storage-fact">{storage.fact}</span>}</> : choice ? <span class="panel-list-choice">{selected ? <Icon role="list.chosen" size="small" /> : null}</span>
      : !trailingValue && (navigation || marked) && target.kind !== "read-only" ? <span class="panel-list-chevron"><Icon role="list.openDetail" size="small" /></span> : null}</>;
  const countId = useId();
  const pendingId = useId();
  const state = target.kind === "button" ? target.state : undefined;
  const declines = !!state && state.kind !== "ready";
  const blockedBy = state?.kind === "unavailable" ? state.by : undefined;
  const trigger = { "aria-describedby": [endCount && countId, blockedBy, state?.kind === "running" && pendingId].filter(Boolean).join(" ") || undefined, class: "panel-list-main", "data-panel-row-trigger": "", "data-wrap-title": wrapTitle || undefined, ...tip.handlers };
  return <><div class="list-row" data-row-menu-owner="" data-panel-row-id={id} data-storage-row={!!storage || undefined} data-storage-depth={storage?.depth} data-setting-id={settingId} data-row-family={sectionFamily} data-row-title-lane={titleLane} data-has-row-control={!!afterActions || undefined} data-panel-row-marked={marked || undefined} data-panel-row-check={check ? "" : undefined} data-panel-row-described={description !== undefined || undefined}
    data-panel-row-navigation={navigation || undefined} data-card-row={card || undefined} data-panel-row-stacked={!!stacked || undefined}
    data-waiting={waiting || undefined} data-row-selected={selected || undefined} data-menu-open={menu.open || undefined}
    aria-current={selected && !choice ? "true" : undefined} {...menu.rowHandlers}>
    {check ? <span class="panel-list-check"><RowCheckbox {...check} id={selects ? checkId : undefined} /></span> : null}
    {target.kind === "link" ? <a {...trigger} href={target.href} onClick={event => {
      if (!target.onNavigate || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); target.onNavigate();
    }}>{primary}</a> : target.kind === "button" ? <button {...trigger} ref={target.triggerRef} type="button" disabled={target.disabled}
      aria-disabled={declines || undefined} aria-busy={state?.kind === "running" || undefined}
      onClick={event => { if (!declines) target.onSelect(event.currentTarget); }}>{primary}{state?.kind === "running" ? <span id={pendingId} hidden>{state.words}</span> : null}</button> : target.kind === "choice" ? <button {...trigger} type="button" disabled={target.disabled}
      aria-pressed={!!selected} onClick={target.onSelect}>{primary}</button> : selects ? <label class="panel-list-main" for={checkId} data-row-check-label="" {...tip.handlers}>{primary}</label>
      : <div class="panel-list-main" {...tip.handlers}>{primary}</div>}
    {endCount && <><span class="panel-list-end-count" aria-hidden="true"><CompactCountBadge count={endCount.count} /></span><span hidden id={countId}>{endCount.label}</span></>}
    <TooltipBubble {...tip.bubble} />
    {options ? <span class="list-row-action" data-row-action=""><RowMenuTrigger menu={menu} /></span> : null}
    {afterActions ? <ActionSlot>{afterActions}</ActionSlot> : null}<RowMenu menu={menu} />
  </div>{error ? <div role="alert" data-section-slot={sectionFamily ? "feedback" : undefined}>{error}</div> : null}{feedback ? <div class="list-row-feedback" data-section-slot={sectionFamily ? "feedback" : undefined}>{feedback}</div> : null}</>;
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
    if (action && active && (action === active || action.contains(active))) action.closest(".list-row")?.querySelector<HTMLElement>("[data-panel-row-trigger]")?.focus();
  }
  render() {
    return this.props.children;
  }
}
