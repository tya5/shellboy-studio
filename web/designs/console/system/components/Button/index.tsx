import { useId } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { Tooltip } from "../Tooltip";
import type { ComponentChildren, JSX, Ref } from "preact";
import { READY, type ControlState } from "../../connection-status";

type Variant = "outline" | "primary" | "ghost" | "floating" | "plain" | "list-action" | "retry" | "warn" | "stop" | "stop-confirm" | "picker-value";

type SharedProps = {
  /** Icon only: `label` becomes the accessible name. */
  icon?: boolean;
  label?: string;
  children: ComponentChildren;
};

/** What a Button's state replaces: a string or flag can never mean "running" (Studio issue 624). */
type StateAttributes = "icon" | "label" | "disabled" | "aria-disabled" | "aria-busy" | "aria-description";
/** A control that is not an action; the Text action form (`ghost` without `icon`) refuses these. */
type NotAction = "role" | "aria-pressed" | "aria-checked" | "aria-current" | "aria-selected";

type NativeProps = SharedProps & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, StateAttributes> & {
  // JSX does not check hyphenated attribute names it does not know, so the state's ARIA attributes are refused by name.
  "aria-disabled"?: never; "aria-busy"?: never; "aria-description"?: never;
  href?: never;
  /** Compact desktop icon target; keeps the full phone target. */
  compactIcon?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  /** What it can do now (`connection-status.ts`); ready when absent. */
  state?: ControlState;
  /** Standing words the person can act on: a caption under a text action, the tooltip of an action with `tooltipSlot`. It stays
   * while the state is running or unavailable; alone it means the button cannot be pressed. */
  reason?: string | undefined;
  /** Transient reason shown only in the tooltip of a text action that declares both slots. */
  passingReason?: string | undefined;
  /** Keep the text action mounted as an inline explanation appears or disappears. */
  reasonSlot?: boolean;
  /** Result of the last press; unlike a reason, it does not block another press. */
  feedback?: string;
  /** Reserve the Tooltip anchor: a raw icon action, or a text action whose reason must not add a line (a card's `actions`). */
  tooltipSlot?: boolean;
  /** Enabled tooltip for icon actions with a disabled reason. */
  actionTooltip?: string;
  describeActionTooltip?: boolean;
};

type TextActionProps = Omit<NativeProps, NotAction> & { [K in NotAction]?: never } & {
  variant: "ghost";
  icon?: false;
  /** Same-screen inspector navigation, with no URL destination. */
  panelLink?: boolean;
};
// Every Button names its form; there is no default variant (Studio issue 658).
type RegularActionProps = NativeProps & {
  variant: Exclude<Variant, "picker-value" | "ghost" | "floating">;
  panelLink?: never;
} | NativeProps & { variant: "ghost" | "floating"; icon: true; panelLink?: never };
type ActionProps = TextActionProps | RegularActionProps | (NativeProps & { variant: "picker-value"; panelLink?: never; icon?: never });

type LinkProps = SharedProps & Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "icon" | "label"> & {
  href: string;
  variant: Exclude<Variant, "list-action" | "picker-value" | "floating">;
  panelLink?: never;
  buttonRef?: never;
};

function buttonClass(variant: Variant, icon: boolean | undefined, panelLink: boolean | undefined, customClass: JSX.ButtonHTMLAttributes<HTMLButtonElement>["class"], compactIcon = false) {
  return ["btn", variant !== "outline" ? `btn-${variant}` : "", variant === "picker-value" || variant === "retry" || variant === "plain" ? "btn-ghost" : "", variant === "ghost" && !icon ? "btn-text" : "", icon ? "btn-icon" : "", icon && compactIcon ? "btn-icon-compact" : "", panelLink ? "btn-panel-link" : "", customClass].filter(Boolean).join(" ");
}

export function Button(props: ActionProps | LinkProps) {
  const reasonId = useId();
  const pendingId = useId();
  if (props.href !== undefined) {
    const { variant, icon, label, children, class: customClass, ...rest } = props;
    return <a class={buttonClass(variant, icon, false, customClass)} aria-label={label} {...rest}>{children}</a>;
  }
  const { variant, panelLink, icon, compactIcon, label, children, buttonRef, state = READY, reason: standingReason, passingReason, reasonSlot, feedback, tooltipSlot, actionTooltip, describeActionTooltip, "aria-describedby": describedBy, onClick, class: customClass, ...rest } = props;
  const bothSlots = reasonSlot && tooltipSlot;
  const caption = bothSlots ? standingReason : undefined;
  const reason = standingReason || (bothSlots ? passingReason : undefined);
  const running = state.kind === "running";
  const by = state.kind === "unavailable" ? state.by : undefined;
  // Natively disabled only when there is nothing to reach: no reason, no named status, no kept focus.
  const native = state.kind === "unavailable" && !by && !state.keepsFocus && !reason;
  const declines = state.kind !== "ready" || !!reason;
  const showTooltip = tooltipSlot;
  const tooltipDescription = showTooltip && !declines && describeActionTooltip && actionTooltip;
  // One computed description: the caller's, the named status, the reason, the pending words (Studio issue 624).
  const description = [describedBy, by, (reason || feedback || tooltipDescription) && reasonId, running && pendingId].filter(Boolean).join(" ") || undefined;
  const action = (
    <button ref={buttonRef} type="button" class={buttonClass(variant, icon, panelLink, customClass, compactIcon)} aria-label={label} disabled={native} aria-disabled={declines && !native ? true : undefined} aria-busy={running || undefined} onClick={declines ? event => {
      event.preventDefault();
      event.stopPropagation();
    } : onClick} aria-describedby={description} {...rest}>
      {variant === "picker-value" ? <><span class="btn-picker-value-text">{children}</span><span class="btn-picker-value-cue" aria-hidden="true"><Icon role="settings.picker" size="small" /></span></>
        : variant === "retry" ? <><Icon role="action.retry" size="small" /><span data-icon-label>{children}</span></> : children}
      {running ? <span id={pendingId} hidden>{state.words}</span> : null}
    </button>
  );
  if (showTooltip) {
    const anchor = <Tooltip label={caption ? undefined : reason ?? actionTooltip}
      descriptionId={!caption && (reason || tooltipDescription) ? reasonId : undefined} tap={!caption && !!reason}>{action}</Tooltip>;
    return bothSlots ? <span class="btn-with-reason">{anchor}{caption ? <span class="muted caption" id={reasonId}>{caption}</span> : null}</span> : anchor;
  }
  return reasonSlot || reason || feedback ? <span class="btn-with-reason">{action}{reason || feedback ? <span class="muted caption" id={reasonId} role={feedback ? "status" : undefined}>{reason ?? feedback}</span> : null}</span> : action;
}

/** More and its Retry are one control. Both forms are the same Button at the same place, so Preact keeps the focused
 * button while its form changes; the Retry draws its own fixed Retry key (Studio issue 658). */
export function ContinuationButton({ retry, t, children, ...props }: NativeProps & { retry: boolean; t: (key: "action.retry") => string }) {
  return retry ? <Button {...props} variant="retry">{t("action.retry")}</Button> : <Button {...props} variant="list-action">{children}</Button>;
}

/**
 * The actions of one form, card or region in one row (Studio issue 658). A reason caption stands under the whole row, never under
 * its own button between the row's actions, so the other actions keep their place when a reason comes or goes.
 */
export function ActionRow({ children, class: customClass, align }: { children: ComponentChildren; class?: string; align?: "end" }) {
  return <div class={customClass ? `action-row ${customClass}` : "action-row"} data-align={align}>{children}</div>;
}

/** The Icon action; `floating` is the Floating action form (Button README). */
export function IconButton({ glyph, label, tooltip = label, floating, ...props }: Omit<NativeProps, "children" | "icon" | "label" | "tooltipSlot"> & { glyph: IconRole; label: string; tooltip?: string; floating?: true }) {
  return <Button variant={floating ? "floating" : "ghost"} {...props} icon tooltipSlot label={label} actionTooltip={tooltip}><Icon role={glyph} size="small" /></Button>;
}
