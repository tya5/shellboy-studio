import { useId } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { Tooltip } from "../Tooltip";
import type { ComponentChildren, JSX, Ref } from "preact";

type Variant = "outline" | "primary" | "ghost" | "list-action" | "warn" | "stop" | "stop-confirm";

type SharedProps = {
  variant?: Variant;
  /** Icon only: `label` becomes the accessible name. */
  icon?: boolean;
  label?: string;
  children: ComponentChildren;
};

type ActionProps = SharedProps & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "icon" | "label"> & {
  href?: never;
  /** Compact desktop icon target; keeps the full phone target. */
  compactIcon?: boolean;
  /** Same-screen inspector navigation, with no URL destination. */
  panelLink?: boolean;
  /** Frame-free current value that opens a picker. */
  pickerValue?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  disabledReason?: string;
  /** Keep the text action mounted as an inline explanation appears or disappears. */
  reasonSlot?: boolean;
  /** Enabled tooltip for icon actions with a disabled reason. */
  actionTooltip?: string;
  describeActionTooltip?: boolean;
};

type LinkProps = SharedProps & Omit<JSX.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "icon" | "label"> & {
  href: string;
  variant?: Exclude<Variant, "list-action">;
  panelLink?: never;
  pickerValue?: never;
  buttonRef?: never;
};

function buttonClass(variant: Variant, icon: boolean | undefined, panelLink: boolean | undefined, customClass: JSX.ButtonHTMLAttributes<HTMLButtonElement>["class"], compactIcon = false) {
  return ["btn", variant !== "outline" ? `btn-${variant}` : "", icon ? "btn-icon" : "", icon && compactIcon ? "btn-icon-compact" : "", panelLink ? "btn-panel-link" : "", customClass].filter(Boolean).join(" ");
}

export function Button(props: ActionProps | LinkProps) {
  const reasonId = useId();
  if (props.href !== undefined) {
    const { variant = "outline", icon, label, children, class: customClass, ...rest } = props;
    return <a class={buttonClass(variant, icon, false, customClass)} aria-label={label} {...rest}>{children}</a>;
  }
  const { variant = "outline", panelLink, pickerValue, icon, compactIcon, label, children, buttonRef, disabledReason, reasonSlot, actionTooltip, describeActionTooltip, disabled, "aria-disabled": ariaDisabled, "aria-describedby": describedBy, onClick, class: customClass, ...rest } = props;
  const reason = disabled || ariaDisabled === true || ariaDisabled === "true" ? disabledReason : undefined;
  const tooltipDescription = icon && !disabled && !ariaDisabled && describeActionTooltip && actionTooltip;
  const action = (
    <button ref={buttonRef} type="button" class={buttonClass(panelLink || pickerValue ? "ghost" : variant, icon, panelLink, pickerValue ? ["btn-picker-value", customClass].filter(Boolean).join(" ") : customClass, compactIcon)} aria-label={label} disabled={disabled && !reason} aria-disabled={reason ? true : ariaDisabled} onClick={reason ? event => {
      event.preventDefault();
      event.stopPropagation();
    } : onClick} aria-describedby={[describedBy, (reason || tooltipDescription) && reasonId].filter(Boolean).join(" ") || undefined} {...rest}>
      {variant === "list-action" ? <span class="btn-list-action-mark" aria-hidden="true">{"\u2026"}</span> : null}
      {pickerValue ? <><span class="btn-picker-value-text">{children}</span><Icon role="settings.picker" size="small" /></> : children}
    </button>
  );
  if (icon && (actionTooltip !== undefined || disabledReason !== undefined)) return <Tooltip label={reason ?? actionTooltip ?? label} descriptionId={reason || tooltipDescription ? reasonId : undefined}>{action}</Tooltip>;
  return reasonSlot || disabledReason !== undefined ? <span class="btn-with-reason">{action}{reason ? <span class="muted caption" id={reasonId}>{reason}</span> : null}</span> : action;
}

export function IconButton({ glyph, label, tooltip = label, ...props }: Omit<ActionProps, "children" | "icon" | "label"> & { glyph: IconRole; label: string; tooltip?: string }) {
  return <Button variant="ghost" {...props} icon label={label} actionTooltip={tooltip}><Icon role={glyph} size="small" /></Button>;
}
