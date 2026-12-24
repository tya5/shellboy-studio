# Button

- **Use for:** Run a single named action. `ghost` for most actions, including every icon-only button in headers, toolbars, rows and cards; `primary` once per region for its main action; `outline` (the default) only for a secondary action beside that primary; `retry` for reading or sending again after a failure; `warn` for answering; `stop` for stopping a Turn, Run, or shell.
- **Do not use for:** Use a plain link (`a`, or `.nav-link` when standalone) for ordinary navigation; when a navigation link is the region's primary action, use `Button variant="primary" href={destination}`; for a same-screen inspector destination without a URL, use the #159 Button with `panelLink` (accent text, underline on hover/focus, normal Button keyboard and touch target); an action that does not navigate (Undo, Dismiss, Reset, Close, a pressed choice) is `ghost`. Use ButtonGroup for choosing one of a few options, and Chip or a tag badge for tags. Never use `ghost` for the primary action.
- **Why:** Design system v2 action strength: a bordered or filled box is reserved for the one primary action and its adjacent secondary action, so the main action stands out and the rest of a region stays quiet.
- **Source:** [Material 3 Buttons](https://m3.material.io/components/all-buttons), [shadcn/ui Button](https://ui.shadcn.com/docs/components/button), [Apple HIG Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons), [Material 3 Icon buttons](https://m3.material.io/components/icon-buttons/overview), [Studio row actions](../../patterns/row-actions.md)

Runs one action. The label says what happens, also while the action is busy: keep the action label, disable the button and put a `role="status"` line beside it. Optional caller classes are additive to the base `.btn` and variant classes.

| Variant | Look | Use |
|---|---|---|
| `primary` | `accent` fill, `on-accent` text | The one main action of a region (Send, Save). |
| `ghost` | No border or fill; `hover` surface on hover, keyboard focus and while its menu or popover is open (`aria-haspopup` + `aria-expanded`). Icon-only ghost buttons draw their icon in `muted` | Most actions, and every icon-only button. |
| `list-action` | Accent text at regular weight, leading neutral ellipsis, no border or fill, padded target of at least 44 CSS px at all widths. | Continue a paged list from within that list, including its end or an expanded child group. Inspector continuation belongs inside the card whose facts it extends. Not for navigation, item rows, or primary or toolbar actions. |
| `retry` | Leading `action.retry` icon and `accent` text, no border or fill; `hover` surface on hover and keyboard focus. While blocked (for example by a lost connection) icon and text are `muted`. Accent text reaches 4.5:1 on `bg`, `panel`, `raised`, `inset` and `hover` in every theme (`test/contract.test.ts`). The icon does not turn; the label stays the accessible name. | Read or send again after a failure, at the place of that failure (a Section status line). |
| `outline` (default) | `line-strong` border, `raised` on hover | Only a secondary action beside a primary one (Cancel next to Delete). Not on its own. |
| `warn`, `stop` | `wait` / `bad` border and text | Answering; stopping model work, a Run, or a shell. |

Icon-only buttons pass `icon` and `label`; `label` becomes the accessible name. Add a tooltip with the same words. The box is `size-control` on desktop and `size-touch` at phone width. `compactIcon` sets an icon button to `size-row-action` at desktop widths without reducing its `size-touch` phone target. Row actions keep `size-row-action` and their hit extension (see `patterns/row-actions.md`).

`Button` with `href` renders a native anchor with the same visual variants and accepts anchor attributes. It does not accept `buttonRef`, `disabled`, or `panelLink`; omit `href` for a native action button.

`buttonRef` exposes the underlying button element when a caller needs to place initial
focus (for example, the Cancel action of an alert dialog) without replacing Button's
styles and semantics with a raw button.

Use `blockedBy` only when an approved settings editor or Undo, RemoteThreadList Refresh or continuation, Instructions Add, Setup Embeddings action, or Studio Storage delete confirmation is blocked by the owner's visible wait Notice. Supply the Notice ID for that action only. The button stays focusable, declines activation, and adds the Notice to its accessible description. No per-control reason is shown when the shared Notice explains the same blocker.

Any action that is blocked only because the connection is lost may use `blockedBy` with `CONNECTION_STATUS_ID`, the status bar's connection status (Studio #590, #603): the status bar is the one visible place of a lost connection, so the action keeps its box, shows no caption and names that status in its accessible description. A read that failed while connected keeps its own words in its place.

Use `disabledReason` for a distinct or standalone reason: text actions retain their caption and icon actions their reason tooltip. For example, Inherit keeps its own explanation when already inherited. Without either reason, `disabled` keeps native semantics. `aria-disabled` without a reason keeps the button focusable and declines activation; use it when the blocker is shown by the surrounding region, for example the Inbox list's `aria-busy` while its questions are reread (Studio #590). `reasonSlot` preserves an existing text-action wrapper even when there is no caption; do not introduce a wrapper or reserve space for the Notice.

Use `IconButton` for a stable tooltip anchor, or declare `tooltipSlot` on a raw icon Button. Set `actionTooltip` to fill the enabled hint. A raw icon Button without an explicit hint shows no tooltip while enabled; its accessible name is not tooltip content. Set `describeActionTooltip` only when that hint adds information (for example, a keyboard shortcut); a hint that repeats the accessible label does not need a description. A standalone blocked reason replaces the enabled hint in the same Tooltip and becomes the description, without replacing the trigger or moving focus. Any separate caller-supplied `aria-describedby` remains associated with the action.

Styles: style.css in this directory

Use `IconButton` for familiar secondary actions with a required accessible label, one stable hover/keyboard Tooltip, and a direct touch target. Adding or removing a disabled reason swaps the tooltip text and description without replacing the focused button. Keep text for primary actions, recovery, or when the scope is not conveyed by an icon.

Use [Icon alignment](../Icon/README.md) for a visible label in an icon-and-label button, not for an icon-only button.
`stop-confirm` is the filled destructive confirmation button. It uses the
`--bad` / `--on-bad` pair. Use it for the final named action, not its trigger.

Guide source Settings (#318): use ghost Browse for the optional path helper, and ghost Remove for the row action that opens confirmation. Only the action that commits removal inside the confirmation sheet uses destructive styling.

Use `variant="picker-value"` on a native action button when its visible value opens a picker. It adds the persistent, decorative down chevron and shares the ghost hover and focus treatment and full touch target. The picker still supplies its own state, dialog semantics, and behavior. Do not use this on links, icon-only actions, or read-only values.

For ordinary controls beside infrequent destructive operations, follow the [mixed-risk rule](../../patterns/row-actions.md#mixed-risk-actions-370); keep the ordinary action visible and route removal through its existing confirmation.

Use a named ghost Button for the in-place layout reset (#435) in the rejection
banner. In Appearance, the Layout Section's built-in default row is the only way
to choose the default (#557). Neither edits a layout or resets a theme.
