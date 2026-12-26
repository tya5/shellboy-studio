import { useId } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { Tooltip } from "../Tooltip";
import type { ComponentChildren, JSX, Ref } from "preact";
import { READY, type ControlState } from "../../connection-status";

type Variant = "outline" | "primary" | "ghost" | "plain" | "list-action" | "retry" | "warn" | "stop" | "stop-confirm" | "picker-value";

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
  /** Standing words the person can act on: a caption under a text action, the tooltip of an icon action. It stays
   * while the state is running or unavailable; alone it means the button cannot be pressed. */
  reason?: string | undefined;
  /** Keep the text action mounted as an inline explanation appears or disappears. */
  reasonSlot?: boolean;
  /** Reserve the Tooltip anchor for a raw icon action. */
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
type RegularActionProps = NativeProps & {
  variant?: Exclude<Variant, "picker-value" | "ghost">;
  panelLink?: boolean;
} | NativeProps & { variant: "ghost"; icon: true; panelLink?: never };
type ActionProps = TextActionProps | RegularActionProps | (NativeProps & { variant: "picker-value"; panelLink?: never; icon?: never });

type LinkProps = SharedProps & Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "icon" | "label"> & {
  href: string;
  variant?: Exclude<Variant, "list-action" | "picker-value">;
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
    const { variant = "outline", icon, label, children, class: customClass, ...rest } = props;
    return <a class={buttonClass(variant, icon, false, customClass)} aria-label={label} {...rest}>{children}</a>;
  }
  const { variant = "outline", panelLink, icon, compactIcon, label, children, buttonRef, state = READY, reason, reasonSlot, tooltipSlot, actionTooltip, describeActionTooltip, "aria-describedby": describedBy, onClick, class: customClass, ...rest } = props;
  const running = state.kind === "running";
  const by = state.kind === "unavailable" ? state.by : undefined;
  // Natively disabled only when there is nothing to reach: no reason, no named status, no kept focus.
  const native = state.kind === "unavailable" && !by && !state.keepsFocus && !reason;
  const declines = state.kind !== "ready" || !!reason;
  const showTooltip = icon && tooltipSlot;
  const tooltipDescription = showTooltip && !declines && describeActionTooltip && actionTooltip;
  const treatment = panelLink ? "ghost" : variant;
  // One computed description: the caller's, the named status, the reason, the pending words (Studio issue 624).
  const description = [describedBy, by, (reason || tooltipDescription) && reasonId, running && pendingId].filter(Boolean).join(" ") || undefined;
  const action = (
    <button ref={buttonRef} type="button" class={buttonClass(treatment, icon, panelLink, customClass, compactIcon)} aria-label={label} disabled={native} aria-disabled={declines && !native ? true : undefined} aria-busy={running || undefined} onClick={declines ? event => {
      event.preventDefault();
      event.stopPropagation();
    } : onClick} aria-describedby={description} {...rest}>
      {treatment === "picker-value" ? <><span class="btn-picker-value-text">{children}</span><span class="btn-picker-value-cue" aria-hidden="true"><Icon role="settings.picker" size="small" /></span></>
        : treatment === "retry" ? <><Icon role="action.retry" size="small" /><span data-icon-label>{children}</span></> : children}
      {running ? <span id={pendingId} hidden>{state.words}</span> : null}
    </button>
  );
  if (showTooltip) return <Tooltip label={reason ?? actionTooltip} descriptionId={reason || tooltipDescription ? reasonId : undefined}>{action}</Tooltip>;
  return reasonSlot || reason ? <span class="btn-with-reason">{action}{reason ? <span class="muted caption" id={reasonId}>{reason}</span> : null}</span> : action;
}

/** More and its Retry are one control; change its treatment without replacing the focused button. */
export function ContinuationButton({ retry, ...props }: NativeProps & { retry: boolean }) {
  const variant = retry ? "retry" : "list-action";
  return <Button {...props} variant={variant} />;
}

export function IconButton({ glyph, label, tooltip = label, ...props }: Omit<NativeProps, "children" | "icon" | "label" | "tooltipSlot"> & { glyph: IconRole; label: string; tooltip?: string }) {
  return <Button variant="ghost" {...props} icon tooltipSlot label={label} actionTooltip={tooltip}><Icon role={glyph} size="small" /></Button>;
}
