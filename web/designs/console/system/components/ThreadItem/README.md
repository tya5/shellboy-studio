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
when the action is revealed or the menu opens. A sidebar row without actions (another Studio's read-only list, Needs you) keeps that column empty and hidden from assistive technology at the same width, so title, mark and age stay at the same x as rows with menus (Studio issue 654). Truncate only if the title text
exceeds its available width. The menu follows shadcn/ui
`DropdownMenu` / Radix and the WAI-ARIA APG Menu Button pattern.

`pending` is the projected count of this Thread's own questions, not its descendants'. When positive, keep only the localized numeral in the existing badge. Append `+` only when `pendingExact` is false (a lower bound). Names start with the visible text (Studio 559, WCAG 2.5.3 Label in Name). The treeitem is named by its visible slots in visual order: title, the pending badge when shown, then age. The link has no `aria-label`; its name is its content. The status label and the full localized count context (for example, `Questions: 17+`) are the treeitem's `aria-describedby` description, once; a row outside the tree puts the count on its link's description.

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


List containers have no inline padding. Row hover and selected backgrounds fill their container width, with square ends; rows own their shared-token insets and nested title indentation does not narrow the highlight. The sidebar row rail owns the menu axis and its full hit area independently of the ThreadGroup chevron; no hit expansion is painted over other slots. References: shadcn/ui SidebarMenuItem/SidebarMenuAction (`showOnHover`), Orca sidebar rows, and approved Studio sidebar mock v8, section 1a B1.

In sidebar selection mode (#36), place the shared RowCheckbox before the link.
The checkbox toggles inclusion without navigating; pinned and ordinary copies
reflect the same Thread ID. Do not show it outside selection mode.

The status mark in the metadata cluster follows [Icon alignment](../Icon/README.md).


The child fold may be uncounted when the accepted scoped list row says `has_children` but has not supplied count evidence. Never render zero in that state. The child continuation uses the shared borderless `Button` list-action variant; after a failed read it is Retry in the `retry` form, one element each (`retry` prop, Studio issue 624). While its own read runs it keeps its label and is `running`. It is a separate `role=treeitem` placed last inside its owning group; it participates in SidebarTree arrow navigation and is not a tabbable control outside the tree. Its words start at the x of the child titles it continues: the capped child indent plus the branch track (`size-row-action`), for Show more and Retry alike (Studio issue 654, decision 8079088357). A band's continuation (Show more, Retry, Refresh after the rows) starts its words at the root titles' x the same way; `OwnerThreadList` draws both.

Tree-item keyboard actions ignore keydowns that belong to IME composition.

An expanded group's child-page refusal uses a plain status line next to its
continuation action. Label that action Retry; do not use a disabled Load more
row as a placeholder when there is no continuation. The store owns read
settlement; the button never retries automatically (#392).
When Core is disconnected, the status explains that recovery is waiting for
reconnect and no Retry action is offered. A page held by its owner's level mark
(the enrolled Studio unreachable) shows no such line: the mark says why (#654).
An expanded group whose first read was interrupted also shows the reconnect
status, without a failure message. When a focused continuation retires while
the group stays open, focus returns to the parent, not to a stale action.

For sidebar parent disclosures (#393), the count and running mark use the
selected owner's exact direct-child totals for the current archive scope, whether
folded or open. Omit an unknown count and show the existing running mark only
for a positive running total. The tooltip summarizes the available facts, not the loaded subtree.

When the sidebar selects this as its leading row, the link declares its laid-out extent to the shell.

In the local owner section, the existing link callback receives the click event
so ordinary activation can switch owners; modified clicks retain link semantics.
A row of another owner, or of Needs you, has no route: it opens by its owner's command. While the cut that holds the row
admits nothing (kept over a lost link, or its last read failed; #654) the row stays where it is, `aria-disabled`, described by
the owner's state mark (`blockedBy`), and opens nothing. A child row follows its own child page's cut, not its parent's; a
child page that has not reached its end keeps its More there, blocked the same way; a refused read of the page shows its own
failure with a usable Retry at the top of the group (#659).

`ThreadItemLoadingRows` shows decorative first-page placeholders indented like child rows, only when the scoped child count is known (Primer Tree View, #451). The parent group owns `aria-busy`; the completion announcement is outside that group so it can be read after the accepted page arrives. Unknown counts use the disclosure spinner alone. Errors and pagination keep their existing rows. If a focused Retry starts the first page, retain the disabled Retry for focus handoff; do not relabel it Loading.

Unread remains bold text, not a badge. A fixed trailing lane holds the published pending count; an empty value never changes the age, child fold, or menu position.

Compact count badges show `9+` for ten or more rather than clipping digits.

The opaque pending CountFact preserves the full localized own-question count in the row name. Its compact badge is capped at 9+ independently of the bold unread marker.

### Sidebar tree layout (H1, user approved 2026-12-15)

Use the leading branch disclosure, title, pending badge, StatusMark, age and
menu in that order. The branch track and depth step are both `size-row-action`;
through visual depth 3, a child track begins at its parent's title, and a leaf reserves the same
empty track without an action. Expanded groups paint a thin decorative `line`
guide below their own disclosure through their descendants. Below the capped depth children share their parent's indent, so the guide stays at the last uncapped column: a line under the parent's own disclosure would cross its children's (#659). Loading rows,
continuations and the group's status line use the same capped visual depth as their sibling rows; ARIA depth stays exact.
`ThreadItemGroupStatus` (a failed child read, or the reconnect wait) starts where the continuation's words start, whether
or not a Retry is shown (#634). Do not clip the full-width row ground.

Reserve the capped `9+` pending badge footprint, `size-icon-small` status slot
and `size-thread-age` age lane even when empty. Use `space-4` between metadata
slots. The title takes all remaining width, ellipsizing within its own slot.
Age remains noninteractive, right-aligned and tabular; the sidebar formatter emits at most
three glyphs and saturates at `99y`. The branch disclosure stays within its own track for every pointer. Coarse
pointers get `size-touch` height without affecting the title or menu hit area.
