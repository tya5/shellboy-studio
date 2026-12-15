# MonitorPopover

Shared accessible popover behavior retained for existing toolbar and model-picker controls. The legacy component name is kept to avoid unrelated API churn (#138); this component does not render or own a Monitor screen.

- **Use for:** A local toolbar or picker popover that needs outside-click and Escape dismissal.
- **Placement:** Next to the control that opens it.
- **Do not use for:** Modal confirmation or long workflows; use a dialog or page-level component.

Styles: shared popover rules in `../shared/popover.css`.
Styles: style.css in this directory.

Escape during IME composition does not dismiss the popover or move focus.

For a retained disabled trigger, pass `disabledReason` to show an in-flow caption below its Button. The trigger stays focusable but cannot activate the popover. Do not use the reason for popover content or owner read feedback.

When the owner already shows the reason in its own notice, pass `blockedTriggerName` with the full accessible name (including the reason). This keeps the trigger focusable and blocked without adding a caption. Do not combine it with `disabledReason`.

`triggerVariant` forwards one Button treatment. Omit it for the default Button, use `ghost` for the existing Composer trigger with its own contents, and use `picker-value` when a current editable Settings value opens a picker. Button owns the frame-free styling and decorative chevron. MonitorPopover owns expanded state, dismissal, and focus behavior; it does not add a cue to read-only facts or to separate Change actions.
