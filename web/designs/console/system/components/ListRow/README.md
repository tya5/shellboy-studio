# ListRow

- **Use for:** Give list items a shared shell with a row-owned action column when the row has a menu; compose Thread links and checkboxes as siblings, or use a button for panel selection.
- **Do not use for:** Use Message for conversation bodies and ThreadGroup for section bands.
- **Why:** The row owns its menu through `useRowMenu`; the panel action slot reserves the full hit area so the existing one-line title can truncate without horizontal scroll. Reserve that space on the menu row even when its trigger is hidden, so the title does not shift. Touch always exposes the action. Rows without a menu do not reserve menu space, with two exceptions that keep the empty column: sidebar Thread rows, so every owner's rows share one geometry (Studio issue 654), and execution rows, so the times of running work share one column (Studio issue 765).
- **Source:** [Studio Thread list (Orca, shadcn/ui, APG)](../../patterns/thread-list.md); [Studio row actions (shadcn/ui, Radix, APG)](../../patterns/row-actions.md)

Shared list shell for one item with an in-flow action slot when that item has a menu. It owns the row
menu state, placement and keyboard handling through `useRowMenu`. Actions reveal
on hover, row focus, selection or while open; touch always shows the action.

Panel items provide a title, an optional `command` caption, and an explicit `target`: a link for a destination, a button for an action, `rowChoice` for one option of a single-choice list, or `readOnlyRow` for static facts. `rowButton` passes the actual row button for focus return. `subtitle` is noninteractive row metadata inside the selection button: text, or a
component that updates on its own (an elapsed-time caption reads the clock itself, so a tick re-renders
only that caption, not the row or its list). Never put controls or links in it. Use `error` for a per-target error, or `feedback` for custom
status and alert content. ListRow places feedback on its own line after the row,
not in the trailing action slot. Keep a live region mounted in `feedback` when
its announcement text changes. Thread rows
supply their native link or checkbox layout; the action stays a sibling of those
controls. For Thread rows, `afterActions` keeps trailing metadata in its existing
position. Panel rows can use this slot for an always-visible, independently
labelled action after the selection button, such as revealing an artifact.
Storage-only rows use the remaining title space before the intrinsic value and fixed disclosure columns. The disclosure lane remains reserved even when the row cannot open, and an optional fact has a separate line. A Storage row may carry the selection checkbox (`check`) in its own leading column, a sibling of the row target: the checkbox selects, the target opens (Large Threads, Studio #671). Ordinary navigation and checkout/action rows keep their existing columns.
In Section lists, a leading icon shares the first title line’s center with the disclosure cue. Align its artwork to the card text edge inside the leading track without moving the title.
A Section list reserves a common title-line value track when any row declares a title-line `value` field (or a choice declares `reason`), even when that field is `undefined`. Otherwise the third track is the width of the disclosure icon; navigation and secondary-line values do not reserve it (#681).
An execution row gives ExecutionLine the available trigger width. The disclosure cue, when present, is a separate trailing sibling inside the trigger; the menu stays outside the trigger in its own lane. Do not put ExecutionLine in the ordinary leading-icon slot.
Do not use for conversation message bodies.

Inspector rows expose `data-panel-row-id` on the row and `data-panel-row-trigger`
on its selection button. If an inspector opens without a row opener (for example
from a conversation link on a phone), Back can find that destination ID in its own
panel and focus the selection button. These hooks do not apply to Thread rows.

A panel row's `afterActions` slot owns focus for its action: when an owner update removes the action while it is the active element, focus moves to the row's own selection button at that moment; when focus is anywhere else, including the page body, nothing moves. Callers render a plain Button there.

References: WAI-ARIA APG Menu Button; shadcn/ui SidebarMenuAction; system `useRowMenu`.

Styles: style.css in this directory

The Possessions section uses these rows for attachment metadata. Its loaded list
retains at most 1,000 rows (shared with the Thread list) to bound memory and
change-hint refresh work. An incomplete cut reports unloaded detail as such.

Outside the sidebar, align row action icons with the 24px section-band chevron column. Sidebar rows reserve the full 44px touch target in normal flow and reduce the end inset by half the difference to keep the icon centered on the row action axis. See patterns/thread-list.md; this is not a list-level control.

When a panel row has a leading icon and one title line, center the icon on
the title's capital height. Title-plus-command rows keep their existing
alignment: the icon centers on the text block, and neither line is trimmed.

Keep the established elapsed-width slot for a full timestamp in a wide Section list: align it at the trailing edge and truncate it within that slot with its full date in the tooltip. Wall-clock and elapsed values keep their own presentation. Only the narrow anatomy releases that width so the same semantic time can wrap in the space before its end-aligned status. The status aligns with the first line of the timestamp, never on a separate line.

In narrow Section lists, give the title the remaining width after the leading mark and real trailing slots. An empty value slot takes no space, a disclosure uses only its own width, and a status value is as wide as its own text (`max-content`, not the stable status track). The title keeps one line and truncates; only a stacked row (`data-panel-row-stacked`) gives its title up to two lines. The control column stays reserved for every row, so a row without an action keeps its title width equal to a row with one (#568). Align an independent switch with the title, without changing its hit target. This is the shared row anatomy, not a caller flag.

A stacked panel row places its title before supporting facts and keeps its menu visible at the row’s top trailing edge. Running shells use it for elapsed time, state, and shell actions. Schedule rows use a title of up to two lines, then the next run and muted On/Off state, with toggle and removal actions in the same top-trailing menu.

Use `card` for a panel row inside a card: the row owns flush inline padding and tabular metadata.

Use the stacked panel-row layout when people need the title to identify an item, such as a request question. The title gets up to two lines; the muted facts line holds the other party and age. A long party label truncates independently instead of competing with the title. The overflow action stays alongside the top of the row.

An Activity attachment row may use the visible action slot for Remove. Keep the selection button separate from the action; use WorkSheet for confirmation and keep unselected references read-only.

`PickerOption` retains picker gestures without changing ordinary panel targets. `ThreadListRow` is the separate shell for sidebar drag/drop and Thread controls. The sidebar row rail owns the real menu button bounds. ThreadGroup owns the band chevron column separately. Do not apply panel hit expansion to sidebar Thread actions.

Picker Places opt into wrapped titles; Picker results can provide a distinct Enter/double-click activation without changing ordinary selection.

Picker result buttons use native click/keyboard for folder navigation and ignore repeated clicks in a multi-click gesture. File results may supply a separate Choose activation.

### Named parts: check, description, text action (#605)

- `check` is the row's own selection checkbox (`RowCheckbox`, native checkbox semantics, labelled by the item). It has its own leading column, a sibling of the row target, so choosing never opens anything. A checked row with no target of its own (`read-only`) selects from its whole main part: that part is the checkbox's native label (no key handler of its own; the pointer shows it), so a press on the title toggles too. With a target, the box stays a sibling and only the box toggles. In a card list row it replaces the leading mark. The title, the subtitle (a short word such as Archived, in its own column) and the trailing value (end-aligned, tabular figures) keep fixed columns whether or not the value is known. In a narrow app every such row has two lines: the title over the full width, then the value and the subtitle.
- `description` is supporting text under the title that wraps instead of truncating, for a row whose explanation must stay readable (the settings row: title, description, trailing action). A described row has no leading mark.
- A text action passed through Section's `action` sits in its own trailing column (`data-row-text-action`), never in the switch/icon control lane.

### Choice rows (#557)

Use `rowChoice` when activating the row chooses it among the rows of one list, for example a theme file, a
layout file or an artifact version. `selected` marks the chosen row: its button carries
`aria-pressed="true"` (others `"false"`), following the WAI-ARIA APG toggle Button pattern that ButtonGroup uses, so the state needs no extra label and the row's name stays its visible
title. The chosen row shows the `list.chosen` check in the trailing lane and keeps the selected surface
(`accent-bg`); a choice row never shows the disclosure chevron, and the check lane keeps its width on unchosen rows.
Do not also set `aria-current` (ListRow sets it only on non-choice selected rows). A row that cannot be chosen now
(an invalid file) is `readOnlyRow` with its reason as the row error; `disabled` covers a choice that is briefly
unavailable, such as while the owner verifies another choice. Do not use a choice row to open a destination or to
toggle several independent options.

### Navigation rows

Use `navigation` when the whole row opens one detail view. Consecutive navigation
rows share thin separators, without a card frame. Pass a semantic leading icon
when it identifies the item; the shared row adds a decorative trailing disclosure
indicator inside the same button. In stacked rows, align the leading icon to
the title, not the metadata; center the trailing chevron on the whole button.
Hover, press and keyboard focus apply to the
whole target. On a push to detail, the screen owns returning focus to the row.
Do not use this mode for expanding content inline, selecting a value, or rows
with independent trailing actions or menus.

A button target's `state` (a `ControlState`, as a Button's) blocks a row that starts an action: the row stays in place and focusable, `aria-disabled` (and `aria-busy` while running), muted with its chevron, its activation declined, and the named status or running words join its description. Only Section's `block` on such a row sets it (Section README); a row that only opens a page to read is never blocked.

References: [Apple HIG: Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables) and [Material 3: Lists](https://m3.material.io/components/lists/guidelines).

Use the button target’s `triggerRef` to restore focus to a navigation row after returning from its
same-pane detail, including when the list has remounted. Use the existing row
button, not a second focus target around it.

Pass `disabledReason` on a retained panel menu action to let Menu place the reason with that entry and keep it reachable by arrow keys. Do not put row status or navigation explanations on menu actions.

For ordinary controls beside infrequent destructive operations, follow the [mixed-risk rule](../../patterns/row-actions.md#mixed-risk-actions-370); keep the ordinary action visible and route removal through its existing confirmation.

For a narrow output card, stack title and subtitle. The card subtitle ellipsizes inside its allocated column instead of overflowing the row and sibling actions.

Conversation panel rows (#457) may supply a leading status mark, title, metadata, and an optional trailing control using the existing ListRow surface. A static fact is not a button. Follow the Apple inspector/logical list pattern: one flat row per item, with the action separate from its navigation target.

For the [Work pending input](https://github.com/tya5/shellboy-studio/issues/512), use the stacked layout with `titleLane: "pending-input"`: the title can ellipsize in the available space beside the existing disclosure cue. Publish the holder in its own noninteractive slot below the title, never in `subtitle` or an action slot. It can wrap independently of ordinary metadata. Keep holder actions separate from the row target; do not opt execution or ordinary metadata rows into this lane.
ListRow owns the pending-input grid and omits the facts wrapper when there is no holder or supporting content. Only comparable controls retain sibling alignment; pending input keeps its own actions in flow without borrowing a sibling control placeholder.

ListRow owns the full text of its ellipsized slots (title, command, subtitle, party, facts, status, value, timestamp, and the execution line's title and command). Each such slot carries `data-truncatable`; the row's selection trigger opens the shared Tooltip on hover and keyboard focus only when a slot is actually cut off. Do not add a native `title` to these slots, and do not wrap them in their own Tooltip.

`endCount` puts a compact count in its own trailing lane. Its localized accessible description remains on the row trigger even when the available width clips the visual badge.

The shared size value keeps a bound with its number and unit. In Breakdown, the title line box anchors the hanging key on the first line.

The Storage title uses the label role. Its computed line height also centers the size, disclosure and swatch; generic secondary statuses keep their own line height.

A card choice with a trailing value keeps a separate mark lane, even when unchosen. Section renders a typed date before that lane at the same precision as property dates. A blocked choice still shows its reason first (#636).

Card choices cap the trailing fact track at half the row so a long date or reason cannot consume the title. The check retains its own track with or without a fact; sheets keep their own choices layout.

The card-choice surface extends one `--space-8` on each side in selected, hover and keyboard-focus states. Content and hit boxes stay on their columns; Section separators stay straight and keep their existing span. A chosen row keeps its accent fill on focus, with the shared focus ring around the expanded surface and above adjacent rows. Sheet choices and other row families keep their own surfaces.

Inside a narrow Home pane (#720), a stacked list link to an Inbox question gets the same two title lines even when the card itself is wider than the narrow Section track breakpoint. The exact request destination holds the full question.
