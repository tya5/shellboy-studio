# Menu

- **Use for:** Short actions opened from a ghost trigger through Popover, with semantic entry icons, toggle items (`checked`) for filters, and separators between distinct groups.
- **Do not use for:** Use MoreMenu or a link for navigation (a route such as Branches never sits among actions), typed Property editor in a Section for forms, and ThreadDeleteDialog for singleton deletion confirmation.
- **Why:** Menu provides keyboard traversal, typeahead and focus return; the caller, not Menu, owns action policy. Design system v2: one icon column for every item keeps all labels on one left edge, and a check shows a toggle's state.
- **Source:** [Radix Dropdown Menu (CheckboxItem, ItemIndicator)](https://www.radix-ui.com/primitives/docs/components/dropdown-menu), [WAI-ARIA APG Menu and Menubar](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/), [Studio row actions](../../patterns/row-actions.md)

A compact WAI-ARIA menu of short actions opened through `Popover`. A closed Menu renders nothing (Radix unmounts closed content): opening builds the panel and its entries, and focus return still uses the captured trigger ([Render lifetime](../../patterns/render-lifetime.md)). Consumers choose
optional item icons by semantic `IconRole` (for example `action.archive`), never by
glyph shape. The active theme owns the role-to-glyph mapping. Menu entries use `<Icon size="menu">`, which maps to the dedicated 16px icon token; other small icons use `size="small"` (15px).

- Pointer opening focuses the menu panel, not its first entry; keyboard opening
  (ArrowDown, Enter, or Space on the trigger) moves focus to the first enabled item.
- Selection closes the menu and restores focus to its trigger. Escape and a press outside
  close it; the captured focus target gets the focus back under the
  [OverlayHost focus policy](../OverlayHost/README.md). Tab closes and lets focus move naturally.
- ArrowUp/ArrowDown stop at the ends (Radix default `loop=false`); Home/PageUp and
  End/PageDown jump to the first and last enabled item. Printable characters use
  typeahead; Menu consumes those presses. Enter/Space activate the focused entry.
  An open menu suspends page-level shortcuts under the [OverlayHost keyboard policy](../OverlayHost/README.md).
- `aria-labelledby` ties the menu to its trigger; the trigger's `aria-controls`
  identifies the menu.
- The modal Popover layer consumes outside pointerdown; its click, auxclick, or
  contextmenu dismisses without activating underlying content.

A selected item's callback is action-only; the owning screen computes any confirmation
target/next-row context from its current list. Menu does not infer delete focus targets
from its Escape return target. Use separators between distinct action groups.
In row menus, `useRowMenu` runs each entry's `capture` at opening; if it returns nothing, the entry is omitted. Menu renders the resulting entries, not the capture policy.
Disabled entries are omitted by application policy. Do not put settings forms or long data-entry controls in a menu.

References (Radix source lines from the Reviewer audit): `dropdown-menu:119,188`
(trigger/menu ID association), `dropdown-menu:192` (focus return), `menu:531`
(keyboard-only entry focus), `menu:390,583` (non-looping movement, Page keys and
typeahead); APG Menu Button and Menu patterns.

Styles are colocated in `system/components/Menu/style.css`.

Styles: style.css in this directory

A paging item may keep the menu open. Selection and mutation items dismiss normally.

When live entries change, focus stays on the current item if it survives, or moves to the nearest surviving item (the menu panel if there are none).

## Icon and check column (design system v2)

- When any item has an `icon` or a `checked` value, every item gets a `size-icon-menu` column (`space-8` to its label), empty where the item has no icon. Labels then share one left edge. Give every action item a semantic icon where one exists, for example `action.editTags` for Edit tags.
- An item with `checked` is a `menuitemcheckbox` with `aria-checked`; when true, its column shows the `menu.checked` mark in `fg`. Use it for filter toggles such as Awaiting you.
- The panel is `panel` (not `raised`), so the `hover` surface of the item under the pointer or keyboard focus is visible. Corners `radius-m`, `shadow-popover`, minimum width `size-menu-min`. Items are `size-control` high, and `size-touch` high when any pointer is coarse (`@media (any-pointer:coarse)`, the condition ConversationRow uses since #548; this rule lives only in Menu's style.css), with `space-6` / `space-8` padding and `radius-s`; destructive items use `bad` and `bad-soft`.
- The trigger is a ghost icon Button with `aria-haspopup="menu"`, which keeps its `hover` surface while the menu is open.

Action entries require a semantic `IconRole`; use the same role for the same
operation across menus. Choice entries use `checked`, not `icon`, and keep the
aligned check column even when unchecked. Separators have neither. Action and
choice labels share [Icon alignment](../Icon/README.md).

Menu and Picker use the same 500 ms prefix matching and repeated-initial cycling in `system/typeahead.ts`.
Use an inert reason-bearing command when the user needs to know why a normally available choice cannot run. It remains readable and keyboard focusable but has no action (APG Menu and Menubar).

Supply `disabledReason` for a retained unavailable action: the reason is an in-flow Button caption, the item remains in menu arrow/typeahead focus, and activation does not select it. Give the item its own label; the reason is not part of the typeahead name. Unexplained disabled items are excluded; do not use a reason to retain a command that does not apply.

Menu lays out links and command Buttons as full-width, start-aligned rows.

The panel is as wide as its longest row up to Popover's width cap, so nothing changes where there is room. Beyond the cap the rows give way instead of the panel scrolling sideways (#643): a label wraps inside its row, and an entry that names a `path` inside its `label` shortens that part from its start, the [LocationPath](../LocationPath/README.md) way (`PathText`). The start of the path goes first, down to its first character and an ellipsis; the last component stays whole while it fits the row. The whole label stays the item's accessible name. The sidebar filter's Directory entries are the entries with a path today. Its caption slot sits below the command; Button still owns the reason association and blocked activation.

Use modalHandoff only for a command that opens an editor or Picker. It closes the menu without restoring focus ahead of the receiving dialog.

For an action that stays in the same surface but changes the focus destination, pass `focusAfterSelect`. Menu closes and invokes this handoff instead of focusing the trigger. Escape and outside dismissal keep the normal return target. Do not use `modalHandoff` for this case.

For a scoped destination, `establish` must synchronously establish the receiving intent. Refusal keeps the menu open. On success, the receiving surface owns focus when it mounts.

## Rows outside a menu

`MenuRow` is the same row for a surface that is not a menu, such as the model picker (#589): full width, start-aligned, long names wrap. With `option` it is one choice of a listbox: a fixed trailing `size-icon-menu` slot holds the check of the saved choice and is empty otherwise, so labels never move; the chosen row also has the `accent-bg` fill. The row stays out of the Tab order, and the one the arrow keys reached (`active`) has the look of a focused menu row. `detail` is a second fact of the row, such as the agent's name for a model value (#597), in its own column at the end of the row, before the trailing slot: `type-label` in `muted`, end-aligned. The columns give way in a fixed order, with no number: (1) the label stands in its full width as long as the row has it; (2) the detail gives way first, wrapping at its words down to its longest word; (3) only then the label breaks inside its word, as in a row without `detail`. The row never grows past its list and the trailing slot stays in view (a grid of `minmax(0, max-content)` for the label and `minmax(min-content, 1fr)` for the detail). A detail with a single word wider than the whole row scrolls sideways. A row without `detail` is the label alone, as before. It is part of the row's accessible name. With `icon` it is an action with a leading icon. A list where every row has the same kind puts its check at the end; a menu that mixes actions and choices keeps the leading column above.

`MenuSurface` provides the same panel padding and tone for compound lists with their own row-level controls.
