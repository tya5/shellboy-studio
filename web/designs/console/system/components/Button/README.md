# Button

- **Use for:** Run a single named action. The form follows from where the action stands (table below): a Text action for every action that shows only words, `retry` for reading again, `primary` once per region for its main action, an Icon action for every icon-only button, `warn` / `stop` / `stop-confirm` for answering, unknown-outcome re-sends and stopping.
- **Do not use for:** Use a plain link (`a`, or `.nav-link` when standalone) for ordinary navigation; when a navigation link is the region's primary action, use `Button variant="primary" href={destination}`; for a same-screen inspector destination without a URL, use the #159 Button with `panelLink` (accent text, underline on hover/focus, normal Button keyboard and touch target). Use ButtonGroup for choosing one of a few options, and Chip or a tag badge for tags. Breadcrumbs, table headers, picker values, tabs, menu entries, list suggestions, chips, disclosures and shown values keep their own components' look through `plain`; they are not Text actions.
- **Why:** An action must look like one at rest without a box (user, 12/24): the colour is the signifier, as for Material 3 text buttons (label in `primary`) and borderless buttons tinted with the app's accent (Apple HIG). A filled box stays for the one main action of a region.
- **Source:** [Material 3 Buttons](https://m3.material.io/components/all-buttons), [shadcn/ui Button](https://ui.shadcn.com/docs/components/button), [Apple HIG Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [Material 3 Icon buttons](https://m3.material.io/components/icon-buttons/overview), [WAI-ARIA APG Button](https://www.w3.org/WAI/ARIA/apg/patterns/button/), [Studio row actions](../../patterns/row-actions.md)

Runs one action. The label says what happens, also while the action runs. Optional caller classes are additive to the base `.btn` and variant classes. A screen passes a variant, never a colour (#624). Every Button names its variant: there is no default, so a Button never takes a form by omission (Studio issue 658). A `panelLink` is a Text action (`ghost`).

### How an action shows it is one, by place (#624)

| Form | Variant | Look | Where |
|---|---|---|---|
| Text action | `ghost` without `icon` (words, or an icon and words such as a back action); `list-action` | `accent` label at regular weight, no border or fill; `hover` surface on hover and keyboard focus. `list-action` keeps its padded target of at least 44 CSS px at all widths. | Every control that runs an action and shows only words, Copy included: a Section heading action, a Notice action, a row's text action, a page's back action, a sheet's or dialog's Cancel, Undo, Dismiss, Reset, Discard. `list-action` continues a paged list from within that list, including its end or an expanded child group; inspector continuation belongs inside the card whose facts it extends. |
| Retry | `retry` | Leading `action.retry` icon and `accent` label, no border or fill; `hover` surface on hover and keyboard focus. Accent text reaches 4.5:1 on `bg`, `panel`, `raised`, `inset` and `hover` in every theme (`test/contract.test.ts`). The icon does not turn; the label stays the accessible name. | Every control that reads again (Retry, Try again, Refresh after a failed read, a failed continuation), or sends again after a failure known not to have been applied (a refused sign-out), at the place of that failure. One form: no ghost, outline, warn, primary or list-action Retry. `check-retry-variant.mjs` reads it at one boundary: `variant="retry"` is a literal, never chosen by a condition, and a key a retry Button draws as its whole label is drawn by no Button of another form. |
| Icon action | `ghost` with `icon` | `muted` icon, tooltip with its name; `hover` surface on hover, keyboard focus and while its menu or popover is open (`aria-haspopup` + `aria-expanded`). | Every icon-only button in headers, toolbars, rows and cards. |
| Floating action | `floating`, only with `icon` (`IconButton floating`) | Round, `raised` fill, `line-strong` border, popover elevation (`filter: drop-shadow`), `muted` icon, tooltip with its name; `hover` surface on hover and keyboard focus. Blocked keeps its fill with the common blocked opacity. | An icon action that floats over scrolling content: Jump to the newest above the composer (Studio issue 658). |
| Main action | `primary` | `accent` fill, `on-accent` text | The one main action of a region (Send, Save). Never `ghost`. |
| Answer, unknown outcome, stop | `warn`, `stop` | `wait` / `bad` border and text | Answering; "Send again" and "Start a new attempt" after an unknown outcome (a new send, not a Retry); stopping model work, a Run, or a shell. |
| Destructive confirmation | `stop-confirm` | `bad` fill, `on-bad` text | The final named action that commits a destructive operation, not its trigger. |
| Not an action | `plain` | No border or fill, the owner's text colour; `hover` surface on hover and keyboard focus. | A control a component draws as something other than an action: a menu entry or option row, a breadcrumb segment, a sortable table header, a path or zoom value, a list suggestion, a chip, a disclosure heading, the Composer's model trigger, an App's error count that opens its menu, a choice drawn by its owner (`aria-pressed`). Never an action, so it never takes the Text action colour; the look comes from the variant, never from the button's contents. A `ghost` without `icon` is a Text action, so its prop type refuses `role`, `aria-pressed`, `aria-checked`, `aria-current` and `aria-selected`; an icon toggle (`ghost` with `icon`) keeps them. |
| Choice | `outline` | `line-strong` border, `raised` on hover, `accent-bg` while pressed | A choice in a set that shows its pressed state (`aria-pressed`), and components that draw their own control (Switch, group toggles). No action takes it. |

Blocked, every form draws its label (and icon) in `muted` with the common blocked opacity. A picker value keeps its chevron (`picker-value`).

### What it can do now (#624)

A Button takes one typed `state` (`ControlState` in `connection-status.ts`) and an optional standing `reason`; nothing else says that it cannot act.

| `state` | Meaning | What the person gets |
|---|---|---|
| `ready` (or absent) | It can be pressed. | |
| `running` with `words` | An action of the same card, form or list runs: its own or a sibling's (a question card's Answer, Decline and Cancel take the same state). | Same place, size, label and focus, the blocked look (`muted`, the common blocked opacity), `aria-disabled` and `aria-busy`; activation is declined. The words join its computed description through a hidden node referenced by `aria-describedby`, after any description the caller gives; no spinner and no line under it, so nothing moves when the action starts or ends. |
| `unavailable` | It cannot be pressed and there is nothing to say here. | With `by`, the ID of a status shown elsewhere (the status bar's connection status, a region's wait Notice): focusable, `aria-disabled`, and that status joins its description. With `keepsFocus`, a background read (a list reread, a first read): focusable, `aria-disabled`, no words; a background read is never a reason. Without either: natively `disabled` (first or last image, nothing selected). |

A sheet's close is the `settings.close` Icon action at the inline end of its heading row (#640). It is not a sibling action: it never takes `running` and always closes. Its footer Cancel is a sibling: `running` while a sent action cannot be stopped, its word unchanged; see WorkSheet. `stop-confirm` keeps its fill on hover and tap, blocked included (#640). Every other close is the same Icon action, never a word (#660): it stands at the inline end of the row it closes (an inline editor's field row, a model list's search row, a notice's actions), and its accessible name is the word it replaced (Close, Dismiss). In an inline editor that commits when its row is left, the close belongs to the row and discards. In a confirmation sheet the one main action is filled: `stop-confirm` when it destroys or stops something (Shell stop, clearing a saved key), `primary` for a plain go-ahead (Restart, Archive, Export, Apply).

`running` wins over `unavailable`: the caller computes one state. The state leaves `running` only through the operation's own settlement (success, failure, refusal, late answer), never a timer; then the same button can be pressed again, and a failure shows where that screen shows failures.

`reason` is words the person can act on ("Enter an answer first"); it is independent of the state, so its caption stays while the button runs or is unavailable, and a reason alone means it cannot be pressed (`aria-disabled`, focusable). A text action shows it as a `muted caption` under the button (in the `reasonSlot` wrapper); an icon action, and a text action with `tooltipSlot`, as its reason tooltip; either way it is part of the description. A text action takes `tooltipSlot` where a line that comes after the fact would push content the person is reading: a card's `actions` (Section README, #671), or a reason that comes and goes while someone types in the same card (free-text Answer, #707). The anchor stays in every state, so the button keeps its place and focus. On touch, a tap on the declining button opens that tooltip (Tooltip README). Never pass a running action's words or a background read as a `reason`. `reasonSlot` preserves an existing text-action wrapper even when there is no caption; do not introduce a wrapper or reserve space for a Notice.

For a text action that declares both `reasonSlot` and `tooltipSlot` (#707), the caption wrapper always contains the Tooltip anchor and its button. Only the reason content changes; the action keeps focus.

| Reason with both slots | When to use it | Where it shows |
| --- | --- | --- |
| `reason` (standing) | A blocker that stays until something outside the field changes. | A visible caption, also used as the button description. It suppresses the passing reason. |
| `passingReason` | A blocker that comes and goes while the person types in the same card, such as an empty draft. | The Tooltip and button description, only while there is no standing reason. |

Either reason blocks activation. Other Buttons keep their existing placement rules.

The operation owner decides why a computed action cannot run as a typed `Block`; `blocked(key, t)` is the one place a computed reason key becomes one (`activity.actionPending` and `core.actionPending` are `running`, the lost connection is `connection`), and `control(block, status)` gives the state and reason. A control blocked only by the lost connection is `unavailable` by the status bar's connection status (Studio #590, #603): it keeps its box, shows no caption and names that status. A read that failed while connected keeps its own words in its place.

**A reason caption stands under the whole action row (Studio issue 658).** When a text action with a reason shares a row with other actions (a form's main action and its Cancel, Test beside a link), put the row in `ActionRow` (exported here): the caption leaves its button's wrapper and stands under the row, so it never pushes a sibling sideways or sits between two actions. The caption keeps its ID and stays the button's description. A text action alone keeps its caption under itself.

Icon-only buttons pass `icon` and `label`; `label` becomes the accessible name. Add a tooltip with the same words. The box is `size-control` on desktop and `size-touch` at phone width. `compactIcon` sets an icon button to `size-row-action` at desktop widths without reducing its `size-touch` phone target. Row actions keep `size-row-action` and their hit extension (see `patterns/row-actions.md`).

`Button` with `href` renders a native anchor with the same visual variants and accepts anchor attributes. It does not accept `buttonRef`, `state`, `reason`, or `panelLink`; omit `href` for a native action button.

`buttonRef` exposes the underlying button element when a caller needs to place initial
focus (for example, the Cancel action of an alert dialog) without replacing Button's
styles and semantics with a raw button.

Use `IconButton` for a stable tooltip anchor, or declare `tooltipSlot` on a raw icon Button (a text action takes it only for its reason, above). Set `actionTooltip` to fill the enabled hint. A raw icon Button without an explicit hint shows no tooltip while enabled; its accessible name is not tooltip content. Set `describeActionTooltip` only when that hint adds information (for example, a keyboard shortcut); a hint that repeats the accessible label does not need a description. A `reason` replaces the enabled hint in the same Tooltip and becomes the description, without replacing the trigger or moving focus. Any separate caller-supplied `aria-describedby` remains associated with the action.

Styles: style.css in this directory

Use `IconButton` for familiar secondary actions with a required accessible label, one stable hover/keyboard Tooltip, and a direct touch target. Adding or removing a `reason` swaps the tooltip text and description without replacing the focused button. Keep text for primary actions, recovery, or when the scope is not conveyed by an icon.

Use [Icon alignment](../Icon/README.md) for a visible label in an icon-and-label button, not for an icon-only button.
`stop-confirm` is the filled destructive confirmation button. It uses the
`--bad` / `--on-bad` pair. Use it for the final named action, not its trigger.

Guide source Settings (#318): use a Text action Browse for the optional path helper, and a Text action Remove for the row action that opens confirmation. Only the action that commits removal inside the confirmation sheet uses destructive styling.

Use `variant="picker-value"` on a native action button when its visible value opens a picker. It adds the persistent, decorative down chevron and shares the ghost hover and focus treatment and full touch target. The picker still supplies its own state, dialog semantics, and behavior. Do not use this on links, icon-only actions, or read-only values.

For ordinary controls beside infrequent destructive operations, follow the [mixed-risk rule](../../patterns/row-actions.md#mixed-risk-actions-370); keep the ordinary action visible and route removal through its existing confirmation.

Use a named Text action for the in-place layout reset (#435) in the rejection
banner. In Appearance, the Layout Section's built-in default row is the only way
to choose the default (#557). Neither edits a layout or resets a theme.

A start-aligned `ActionRow` hangs its first Text action by its inline padding and border, including inside a reason wrapper. The caption stays on the row edge and the target, hover and focus keep their size. Filled, outlined and Retry first actions and end-aligned Section actions keep their existing position (#636).

Use `ActionRow align="end"` for end-aligned actions and their captions. An end-aligned caption balances its lines, so a short last line never stands alone under the row. `feedback` is a settled result announced in the caption and described by the button; unlike `reason`, it leaves the action pressable.

End-aligned action slots set `--action-row-first-text-offset` to zero on their ActionRow; the row does not need to know which component owns the slot.
