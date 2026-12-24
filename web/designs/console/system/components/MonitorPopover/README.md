# MonitorPopover

The model chooser's trigger Button and the shared [Popover](../Popover/README.md) it opens. The legacy component name is kept to avoid unrelated API churn (#138); this component does not render or own a Monitor screen.

- **Use for:** A local picker popover that opens from a Button and holds a search field and its choices.
- **Placement:** Popover owns it (#591): on the side of the trigger with room, start edges aligned, never beyond the window.
- **Do not use for:** Modal confirmation or long workflows; use a dialog or page-level component. Use Menu for actions.

Popover owns placement, dismissal and focus: focus enters the first control (the search field), and a close by Escape or a choice returns it to the trigger, also while the trigger is blocked. Escape during IME composition does not dismiss the popover or move focus. The caller owns whether it is open.

Pass the trigger's `state` ([Button](../Button/README.md)) while an action it belongs to runs or it is unavailable. When the trigger cannot open for a reason the person can act on, pass `blockedTriggerName` with the full accessible name (including the reason): the trigger stays focusable and blocked without a caption. A running state still shows while a reason names the trigger. Do not use either for popover content or owner read feedback.

`triggerVariant` forwards one Button treatment. Omit it for the default Button, use `plain` for the existing Composer trigger with its own contents, and use `picker-value` when a current editable Settings value opens a picker. Button owns the frame-free styling and decorative chevron. It does not add a cue to read-only facts or to separate Change actions.

Styles: style.css in this directory
