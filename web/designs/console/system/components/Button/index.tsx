import { useId } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { Tooltip } from "../Tooltip";
import type { ComponentChildren, JSX, Ref } from "preact";

type Variant = "outline" | "primary" | "ghost" | "list-action" | "retry" | "warn" | "stop" | "stop-confirm" | "picker-value";

type SharedProps = {
  /** Icon only: `label` becomes the accessible name. */
  icon?: boolean;
  label?: string;
  children: ComponentChildren;
};

type NativeProps = SharedProps & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "icon" | "label"> & {
  href?: never;
  /** Compact desktop icon target; keeps the full phone target. */
  compactIcon?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  disabledReason?: string;
  /** ID of the owning surface Notice for this action's blocker. */
  blockedBy?: string;
  /** Keep the text action mounted as an inline explanation appears or disappears. */
  reasonSlot?: boolean;
  /** Reserve the Tooltip anchor for a raw icon action. */
  tooltipSlot?: boolean;
  /** Enabled tooltip for icon actions with a disabled reason. */
  actionTooltip?: string;
  describeActionTooltip?: boolean;
};

type RegularActionProps = NativeProps & {
  variant?: Exclude<Variant, "picker-value">;
  /** Same-screen inspector navigation, with no URL destination. */
  panelLink?: boolean;
};
type ActionProps = RegularActionProps | (NativeProps & { variant: "picker-value"; panelLink?: never; icon?: never });

type LinkProps = SharedProps & Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "icon" | "label"> & {
  href: string;
  variant?: Exclude<Variant, "list-action" | "picker-value">;
  panelLink?: never;
  buttonRef?: never;
};

function buttonClass(variant: Variant, icon: boolean | undefined, panelLink: boolean | undefined, customClass: JSX.ButtonHTMLAttributes<HTMLButtonElement>["class"], compactIcon = false) {
  return ["btn", variant !== "outline" ? `btn-${variant}` : "", variant === "picker-value" || variant === "retry" ? "btn-ghost" : "", icon ? "btn-icon" : "", icon && compactIcon ? "btn-icon-compact" : "", panelLink ? "btn-panel-link" : "", customClass].filter(Boolean).join(" ");
}

export function Button(props: ActionProps | LinkProps) {
  const reasonId = useId();
  if (props.href !== undefined) {
    const { variant = "outline", icon, label, children, class: customClass, ...rest } = props;
    return <a class={buttonClass(variant, icon, false, customClass)} aria-label={label} {...rest}>{children}</a>;
  }
  const { variant = "outline", panelLink, icon, compactIcon, label, children, buttonRef, disabledReason, blockedBy, reasonSlot, tooltipSlot, actionTooltip, describeActionTooltip, disabled, "aria-disabled": ariaDisabled, "aria-describedby": describedBy, onClick, class: customClass, ...rest } = props;
  const blocked = disabled || ariaDisabled === true || ariaDisabled === "true";
  const ownerDescription = blocked ? blockedBy : undefined;
  const reason = blocked ? disabledReason : undefined;
  const reasoned = reason || ownerDescription;
  // aria-disabled keeps the focus and always declines; its blocker is described elsewhere when there is no reason.
  const declines = reasoned || ariaDisabled === true || ariaDisabled === "true";
  const showTooltip = icon && tooltipSlot;
  const tooltipDescription = showTooltip && !disabled && !ariaDisabled && describeActionTooltip && actionTooltip;
  const treatment = panelLink ? "ghost" : variant;
  const action = (
    <button ref={buttonRef} type="button" class={buttonClass(treatment, icon, panelLink, customClass, compactIcon)} aria-label={label} disabled={disabled && !reasoned} aria-disabled={reasoned ? true : ariaDisabled} onClick={declines ? event => {
      event.preventDefault();
      event.stopPropagation();
    } : onClick} aria-describedby={[describedBy, ownerDescription || ((reason || tooltipDescription) && reasonId)].filter(Boolean).join(" ") || undefined} {...rest}>
      {treatment === "picker-value" ? <><span class="btn-picker-value-text">{children}</span><span class="btn-picker-value-cue" aria-hidden="true"><Icon role="settings.picker" size="small" /></span></>
        : treatment === "retry" ? <><Icon role="action.retry" size="small" /><span data-icon-label>{children}</span></> : children}
    </button>
  );
  if (showTooltip) return <Tooltip label={ownerDescription ? undefined : reason ?? actionTooltip} descriptionId={!ownerDescription && (reason || tooltipDescription) ? reasonId : undefined}>{action}</Tooltip>;
  const inlineReason = ownerDescription ? undefined : reason;
  return reasonSlot || inlineReason ? <span class="btn-with-reason">{action}{inlineReason ? <span class="muted caption" id={reasonId}>{inlineReason}</span> : null}</span> : action;
}

export function IconButton({ glyph, label, tooltip = label, ...props }: Omit<RegularActionProps, "children" | "icon" | "label" | "tooltipSlot"> & { glyph: IconRole; label: string; tooltip?: string }) {
  return <Button variant="ghost" {...props} icon tooltipSlot label={label} actionTooltip={tooltip}><Icon role={glyph} size="small" /></Button>;
}
