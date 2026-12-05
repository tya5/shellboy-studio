import { useId } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { Tooltip } from "../Tooltip";
import type { ComponentChildren, JSX, Ref } from "preact";

type Variant = "outline" | "primary" | "ghost" | "list-action" | "warn" | "stop" | "stop-confirm" | "picker-value";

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
  /** Keep the text action mounted as an inline explanation appears or disappears. */
  reasonSlot?: boolean;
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
  return ["btn", variant !== "outline" ? `btn-${variant}` : "", variant === "picker-value" ? "btn-ghost" : "", icon ? "btn-icon" : "", icon && compactIcon ? "btn-icon-compact" : "", panelLink ? "btn-panel-link" : "", customClass].filter(Boolean).join(" ");
}

export function Button(props: ActionProps | LinkProps) {
  const reasonId = useId();
  if (props.href !== undefined) {
    const { variant = "outline", icon, label, children, class: customClass, ...rest } = props;
    return <a class={buttonClass(variant, icon, false, customClass)} aria-label={label} {...rest}>{children}</a>;
  }
  const { variant = "outline", panelLink, icon, compactIcon, label, children, buttonRef, disabledReason, reasonSlot, actionTooltip, describeActionTooltip, disabled, "aria-disabled": ariaDisabled, "aria-describedby": describedBy, onClick, class: customClass, ...rest } = props;
  const reason = disabled || ariaDisabled === true || ariaDisabled === "true" ? disabledReason : undefined;
  const tooltipDescription = icon && !disabled && !ariaDisabled && describeActionTooltip && actionTooltip;
  const treatment = panelLink ? "ghost" : variant;
  const action = (
    <button ref={buttonRef} type="button" class={buttonClass(treatment, icon, panelLink, customClass, compactIcon)} aria-label={label} disabled={disabled && !reason} aria-disabled={reason ? true : ariaDisabled} onClick={reason ? event => {
      event.preventDefault();
      event.stopPropagation();
    } : onClick} aria-describedby={[describedBy, (reason || tooltipDescription) && reasonId].filter(Boolean).join(" ") || undefined} {...rest}>
      {treatment === "list-action" ? <span class="btn-list-action-mark" aria-hidden="true">{"\u2026"}</span> : null}
      {treatment === "picker-value" ? <><span class="btn-picker-value-text">{children}</span><span class="btn-picker-value-cue" aria-hidden="true"><Icon role="settings.picker" size="small" /></span></> : children}
    </button>
  );
  if (icon && (actionTooltip !== undefined || disabledReason !== undefined)) return <Tooltip label={reason ?? actionTooltip ?? label} descriptionId={reason || tooltipDescription ? reasonId : undefined}>{action}</Tooltip>;
  return reasonSlot || disabledReason !== undefined ? <span class="btn-with-reason">{action}{reason ? <span class="muted caption" id={reasonId}>{reason}</span> : null}</span> : action;
}

export function IconButton({ glyph, label, tooltip = label, ...props }: Omit<RegularActionProps, "children" | "icon" | "label"> & { glyph: IconRole; label: string; tooltip?: string }) {
  return <Button variant="ghost" {...props} icon label={label} actionTooltip={tooltip}><Icon role={glyph} size="small" /></Button>;
}
