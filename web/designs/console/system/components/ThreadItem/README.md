# ThreadItem

- **Use for:** Render a sidebar Thread as a link with its status, depth, descendant summary and in-flow actions.
- **Do not use for:** Use SelectRow when multi-selection is the main task and ThreadGroup for group headings.
- **Why:** A fixed trailing action rail keeps the title stable across menu states; bold title, not an extra status mark, denotes unread completion.
- **Source:** [Studio Thread list (Orca, shadcn/ui, APG)](../../patterns/thread-list.md); [Studio row actions (shadcn/ui, Radix, APG)](../../patterns/row-actions.md)

A sidebar Thread row composed on `ThreadListRow`, with a navigable title, status, count
and depth. At phone width its title link fills the row's touch-height area; the
menu remains a separate trailing action. `ThreadListRow` owns the in-flow actions and menu state. Follow shadcn/ui
`SidebarMenuAction` (`showOnHover`): hover-capable devices reveal the action on row
hover, `:focus-within`, selection, or an open menu; touch devices always show it.
The title owns the remaining link width after the status and fixed pending lane.
The trailing menu rail is separate from the link and never changes that width
when the action is revealed or the menu opens. Truncate only if the title text
exceeds its available width. The menu follows shadcn/ui
`DropdownMenu` / Radix and the WAI-ARIA APG Menu Button pattern.

`pending` is the projected count of this Thread's own questions, not its descendants'. When positive, keep only the localized numeral in the existing badge. Append `+` only when `pendingExact` is false (a lower bound). The link’s accessible name includes the title, activity label if present, and localized count context once (for example, `Questions: 17+`).

The caller's `linkId` identifies the title link and names the stable treeitem. The
treeitem owns both the row and its optional child group, and carries the sidebar's
roving focus. If the claimed row is removed, the list advances to the next item
or its heading.

Styles are colocated in `system/components/ThreadItem/style.css`.

The `age` slot is noninteractive metadata. A live child owns its own clock subscription; the row does not subscribe.

Styles: style.css in this directory

Use the child disclosure only on parent rows. The treeitem preserves Left/Right disclosure and the separate action keeps ArrowDown. See patterns/thread-list.md (Orca, shadcn/ui Sidebar, WAI-ARIA tree).

In the sidebar only, unread completion is shown by a bold title, not a badge or distinct status mark (Orca worktrees and sidebar mock 1d). The row menu offers Mark as read or Mark as unread. Do not signal child unread through the parent chip.

The sidebar supplies the unread presentation from `AppModel`; clicking the link does not mark it read until the conversation route and its detail are available. Read/unread menu actions are unavailable when the list row has no answer ID.


List containers have no inline padding. Row hover and selected backgrounds fill their container width, with square ends; rows own their shared-token insets and nested title indentation does not narrow the highlight. Align trailing row action icons with the shared 24px `size-row-action` column, except in compact desktop rows as described below. On phones and non-hover devices, the 44px action column uses part of the sidebar row end inset to keep the icon centered on that same axis. References: shadcn/ui SidebarMenuItem/SidebarMenuAction (`showOnHover`), Orca sidebar rows, and approved Studio sidebar mock v8, section 1a B1.

In sidebar selection mode (#36), place the shared RowCheckbox before the link.
The checkbox toggles inclusion without navigating; pinned and ordinary copies
reflect the same Thread ID. Do not show it outside selection mode.

The Thread title beside its status mark follows [Icon alignment](../Icon/README.md).


The child fold may be uncounted when the accepted scoped list row says `has_children` but has not supplied count evidence. Never render zero in that state. The child continuation uses the shared borderless `Button` list-action variant. It is a separate `role=treeitem` placed last inside its owning group; it participates in SidebarTree arrow navigation and is not a tabbable control outside the tree. Its inset uses the same capped depth classes and spacing tokens as the direct child rows. Band-level continuation controls do not use this inset.

Tree-item keyboard actions ignore keydowns that belong to IME composition.

An expanded group's child-page refusal uses a plain status line next to its
continuation action. Label that action Retry; do not use a disabled Load more
row as a placeholder when there is no continuation. The store owns read
settlement; the button never retries automatically (#392).
When Core is disconnected, the status explains that recovery is waiting for
reconnect and no Retry action is offered.
An expanded group whose first read was interrupted also shows the reconnect
status, without a failure message. When a focused continuation retires while
the group stays open, focus returns to the parent, not to a stale action.

For sidebar parent disclosures (#393), the count and running mark use the
selected owner's exact direct-child totals for the current archive scope, whether
folded or open. Omit an unknown count and show the existing running mark only
for a positive running total. The chip is not a count of the loaded subtree.

When the sidebar selects this as its leading row, the link declares its laid-out extent to the shell.

In the local owner section, the existing link callback receives the click event
so ordinary activation can switch owners; modified clicks retain link semantics.

`ThreadItemLoadingRows` shows decorative first-page placeholders indented like child rows, only when the scoped child count is known (Primer Tree View, #451). The parent group owns `aria-busy`; the completion announcement is outside that group so it can be read after the accepted page arrives. Unknown counts use the disclosure spinner alone. Errors and pagination keep their existing rows. If a focused Retry starts the first page, retain the disabled Retry for focus handoff; do not relabel it Loading.

Unread remains bold text, not a badge. A fixed trailing lane holds the published pending count; an empty value never changes the age, child fold, or menu position.

Compact count badges show `9+` for ten or more rather than clipping digits.

The opaque pending CountFact preserves the full localized own-question count in the row name. Its compact badge is capped at 9+ independently of the bold unread marker.

Use the compact density only in the sidebar list at 260 CSS px or narrower and
in the sidebar's phone layout (#485). The dedicated
`space-sidebar-thread-depth` step aligns Thread rows, their loading rows and
continuations. Compact nesting caps the visual inset at one step; tree semantics
retain the actual depth. Wider desktop sidebars retain the standard step. The compact
Child chip and fixed own-pending badge lane leave the title enough room to show
at least the first word even when the running mark, menu and all count lanes
are present alongside the fixed inline age lane. Only compact desktop rows
with a menu put the button in the end inset (12 CSS px farther out); phone hit
geometry and wider desktop rows are unchanged. Status, title, pending badge,
child chip, age, and menu occupy separate slots. The title takes the remaining
link width and ellipsizes within that slot. The own-pending badge keeps its
separate `9+` cap. Do not opt into compact density from individual screens.
