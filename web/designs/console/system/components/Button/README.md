# Button

- **Use for:** Run a single named action. The form follows from where the action stands (table below): a Text action for every action that shows only words, `retry` for reading again, `primary` once per region for its main action, an Icon action for every icon-only button, `warn` / `stop` / `stop-confirm` for answering, unknown-outcome re-sends and stopping.
- **Do not use for:** Use a plain link (`a`, or `.nav-link` when standalone) for ordinary navigation; when a navigation link is the region's primary action, use `Button variant="primary" href={destination}`; for a same-screen inspector destination without a URL, use the #159 Button with `panelLink` (accent text, underline on hover/focus, normal Button keyboard and touch target). Use ButtonGroup for choosing one of a few options, and Chip or a tag badge for tags. Breadcrumbs, table headers, picker values, tabs, menu entries, list suggestions, chips, disclosures and shown values keep their own components' look through `plain`; they are not Text actions.
- **Why:** An action must look like one at rest without a box (user, 12/24): the colour is the signifier, as for Material 3 text buttons (label in `primary`) and borderless buttons tinted with the app's accent (Apple HIG). A filled box stays for the one main action of a region.
- **Source:** [Material 3 Buttons](https://m3.material.io/components/all-buttons), [shadcn/ui Button](https://ui.shadcn.com/docs/components/button), [Apple HIG Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [Material 3 Icon buttons](https://m3.material.io/components/icon-buttons/overview), [WAI-ARIA APG Button](https://www.w3.org/WAI/ARIA/apg/patterns/button/), [Studio row actions](../../patterns/row-actions.md)

Runs one action. The label says what happens, also while the action is busy. Optional caller classes are additive to the base `.btn` and variant classes. A screen passes a variant, never a colour (#624).

### How an action shows it is one, by place (#624)

| Form | Variant | Look | Where |
|---|---|---|---|
| Text action | `ghost` without `icon` (words, or an icon and words such as a back action); `list-action` | `accent` label at regular weight, no border or fill; `hover` surface on hover and keyboard focus. `list-action` keeps its padded target of at least 44 CSS px at all widths. | Every control that runs an action and shows only words, Copy included: a Section heading action, a Notice action, a row's text action, a page's back action, a sheet's or dialog's Cancel and Close, Undo, Dismiss, Reset, Discard. `list-action` continues a paged list from within that list, including its end or an expanded child group; inspector continuation belongs inside the card whose facts it extends. |
| Retry | `retry` | Leading `action.retry` icon and `accent` label, no border or fill; `hover` surface on hover and keyboard focus. Accent text reaches 4.5:1 on `bg`, `panel`, `raised`, `inset` and `hover` in every theme (`test/contract.test.ts`). The icon does not turn; the label stays the accessible name. | Every control that reads again (Retry, Try again, Refresh after a failed read, a failed continuation), or sends again after a failure known not to have been applied (a refused sign-out), at the place of that failure. One form: no ghost, outline, warn, primary or list-action Retry (`check-retry-variant.mjs`). |
| Icon action | `ghost` with `icon` | `muted` icon, tooltip with its name; `hover` surface on hover, keyboard focus and while its menu or popover is open (`aria-haspopup` + `aria-expanded`). | Every icon-only button in headers, toolbars, rows and cards. |
| Main action | `primary` | `accent` fill, `on-accent` text | The one main action of a region (Send, Save). Never `ghost`. |
| Answer, unknown outcome, stop | `warn`, `stop` | `wait` / `bad` border and text | Answering; "Send again" and "Start a new attempt" after an unknown outcome (a new send, not a Retry); stopping model work, a Run, or a shell. |
| Destructive confirmation | `stop-confirm` | `bad` fill, `on-bad` text | The final named action that commits a destructive operation, not its trigger. |
| Not an action | `plain` | No border or fill, the owner's text colour; `hover` surface on hover and keyboard focus. | A control a component draws as something other than an action: a menu entry or option row, a breadcrumb segment, a sortable table header, a path or zoom value, a list suggestion, a chip, a disclosure heading, the Composer's model trigger, a choice drawn by its owner (`aria-pressed`). Never an action, so it never takes the Text action colour; the look comes from the variant, never from the button's contents (`check-button-forms.mjs`). |
| Choice | `outline` (default) | `line-strong` border, `raised` on hover, `accent-bg` while pressed | A choice in a set that shows its pressed state (`aria-pressed`), and components that draw their own control (Switch, group toggles). No action takes it. |

Blocked, every form draws its label (and icon) in `muted` with the common blocked opacity. A picker value keeps its chevron (`picker-value`).

### While its own action runs (#624)

Pass `busy` with the pending text. The button keeps its place, its size and its label, and looks blocked (`muted`, the common blocked opacity). It is `aria-disabled` and `aria-busy`, declines activation, and the pending text is only its accessible description (`aria-description`); no spinner and no line is inserted under it, so nothing moves when the action starts or ends. The controls a running action blocks in the same card or form (a question card's Answer, Decline and Cancel) take the same `busy`. When the action ends, in whatever way, the button is as before; a failure shows where that screen shows failures today. A reason the person can act on ("Enter an answer first") stays visible as its caption (`disabledReason`). A computed reason of `activity.actionPending` becomes `busy` in `controlBlock` (`connection-status.ts`).

Icon-only buttons pass `icon` and `label`; `label` becomes the accessible name. Add a tooltip with the same words. The box is `size-control` on desktop and `size-touch` at phone width. `compactIcon` sets an icon button to `size-row-action` at desktop widths without reducing its `size-touch` phone target. Row actions keep `size-row-action` and their hit extension (see `patterns/row-actions.md`).

`Button` with `href` renders a native anchor with the same visual variants and accepts anchor attributes. It does not accept `buttonRef`, `disabled`, or `panelLink`; omit `href` for a native action button.

`buttonRef` exposes the underlying button element when a caller needs to place initial
focus (for example, the Cancel action of an alert dialog) without replacing Button's
styles and semantics with a raw button.

Use `blockedBy` only when an approved settings editor or Undo, RemoteThreadList Refresh or continuation, Instructions Add, Setup Embeddings action, or Studio Storage delete confirmation is blocked by the owner's visible wait Notice. Supply the Notice ID for that action only. The button stays focusable, declines activation, and adds the Notice to its accessible description. No per-control reason is shown when the shared Notice explains the same blocker.

Any action that is blocked only because the connection is lost may use `blockedBy` with `CONNECTION_STATUS_ID`, the status bar's connection status (Studio #590, #603): the status bar is the one visible place of a lost connection, so the action keeps its box, shows no caption and names that status in its accessible description. A read that failed while connected keeps its own words in its place.

Use `disabledReason` for a distinct or standalone reason the person can act on: a text action shows it as a `muted caption` line under the button (in the `reasonSlot` wrapper), an icon action as its reason tooltip; it is the action's description. Never pass a running action's pending text as `disabledReason`; that is `busy`. For example, Inherit keeps its own explanation when already inherited. Without either reason, `disabled` keeps native semantics. `aria-disabled` without a reason keeps the button focusable and declines activation; use it when the blocker is shown by the surrounding region, for example the Inbox list's `aria-busy` while its questions are reread (Studio #590). `reasonSlot` preserves an existing text-action wrapper even when there is no caption; do not introduce a wrapper or reserve space for the Notice.

Use `IconButton` for a stable tooltip anchor, or declare `tooltipSlot` on a raw icon Button. Set `actionTooltip` to fill the enabled hint. A raw icon Button without an explicit hint shows no tooltip while enabled; its accessible name is not tooltip content. Set `describeActionTooltip` only when that hint adds information (for example, a keyboard shortcut); a hint that repeats the accessible label does not need a description. A standalone blocked reason replaces the enabled hint in the same Tooltip and becomes the description, without replacing the trigger or moving focus. Any separate caller-supplied `aria-describedby` remains associated with the action.

Styles: style.css in this directory

Use `IconButton` for familiar secondary actions with a required accessible label, one stable hover/keyboard Tooltip, and a direct touch target. Adding or removing a disabled reason swaps the tooltip text and description without replacing the focused button. Keep text for primary actions, recovery, or when the scope is not conveyed by an icon.

Use [Icon alignment](../Icon/README.md) for a visible label in an icon-and-label button, not for an icon-only button.
`stop-confirm` is the filled destructive confirmation button. It uses the
`--bad` / `--on-bad` pair. Use it for the final named action, not its trigger.

Guide source Settings (#318): use a Text action Browse for the optional path helper, and a Text action Remove for the row action that opens confirmation. Only the action that commits removal inside the confirmation sheet uses destructive styling.

Use `variant="picker-value"` on a native action button when its visible value opens a picker. It adds the persistent, decorative down chevron and shares the ghost hover and focus treatment and full touch target. The picker still supplies its own state, dialog semantics, and behavior. Do not use this on links, icon-only actions, or read-only values.

For ordinary controls beside infrequent destructive operations, follow the [mixed-risk rule](../../patterns/row-actions.md#mixed-risk-actions-370); keep the ordinary action visible and route removal through its existing confirmation.

Use a named Text action for the in-place layout reset (#435) in the rejection
banner. In Appearance, the Layout Section's built-in default row is the only way
to choose the default (#557). Neither edits a layout or resets a theme.
