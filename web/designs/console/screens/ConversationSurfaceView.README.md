# Conversation surface

Use `ConversationSurfaceView` as the screen-local Conversation layout. Supply
one status row for the surface, outside the scrolling History slot. Supply
History, the held row and Composer for the admitted Thread only. Compose the
inspector frame and shell-stop dialog outside the body view. The inspector
frame receives its dock or sheet placement from the App frame projection.
The surface mounts the status row under the same admission as the held row and
Composer; a switch to another open Thread keeps the same row in place.
The status and held rows ([ConversationRow](../system/components/ConversationRow/README.md)) are the only rows
between History and the composer, in that order. Without admission, the
surface renders the no-selection action or the open failure. With Conversation tabs, that failure has an in-place
Retry; without tabs, keep the existing failure and address. If the surface
still admits the previous Thread, its inspector remains bound; the open error
belongs only to the Conversation body.
A confirmed deleted tab shows a deleted message, not Retry or old inspector content.

Use `ConversationHistoryView` for the loading, unsupported, or bound window
placement. Before the owner handshake, use loading; unsupported requires a
connected owner that did not advertise positional History. In the window case, render the existing `WindowedScroll` binding;
do not create another reader. A handoff overflow note belongs to the qualified
accepted cut, not to the loading or unsupported state. Rejected cross-scope
inputs are not user-visible History rows.

Do not use the surface to admit a Thread, qualify a publication, bind viewport
or body observation, or own phone visibility. The screen binding supplies those
facts and callbacks, including return focus for the sheets.

With footer Apps, the surface declares one composite extent for the fixed
Conversation column: history placeholders, status row and stop note, held row, unconfirmed
send, composer, and the compact panel opener.
Put new in-flow neighbors of History in that block, not beside it. The bound
History viewport declares its own minimum; its rows and banners scroll inside
it. Out-of-flow announcements, diagnostics and inspector sheets are not part
of the composite extent.

The existing pending-input holder label uses Core's committed hold decision
for the exact pending message ID. The Conversation adds no hold caption. Each visible Thread binding reads one
`history.pending_cohort` baseline when it mounts, then one
pending-only read for a newly accepted send not already covered by a committed
cut, or for lost offer coverage. Overlapping demand keeps the active read;
only new demand it cannot prove needs another read. A newer complete offer
can settle queued loss, and a proved ID settles its send. Partial cuts keep
uncovered displayed IDs unchanged. A covered offer is applied without a read.
Do not poll `message.get` or infer holds from running shells.

At desktop width the optional DocumentTabs strip sits above History inside
the Conversation column; the inspector is outside the one tab panel.

A tab waits for the first accepted Thread detail before publishing History,
Composer, or built-in inspector pages. An initial detail refusal retries just that detail.

When the local Conversation fits multiple columns, its measured content slot supplies
one keyed surface per visible Thread. The Conversation columns own one inspector
frame beside those surfaces; the selected surface supplies its built-in content. Do not mount a second surface for tabs folded into the last column.
The fixed slot keeps the docked inspector's width while it loads or cannot
admit a Thread in a multi-column arrangement. Opening shows loading rows;
deletion or refusal keeps usable inspector tabs and an empty body, without
any Thread actions or previous Thread data.

Keep the shared dock in the Conversation render tree: its descriptions and
controls share the page's ID namespace. The shell publishes one reservation
for the right panel (the saved, dragged or default width, or the rail when
collapsed; none where it does not dock), and the panes are fitted to what is
left whether or not the panel shows a Thread. An action inside a pane that
opens the inspector (Work, step details, Thread settings, a trial's schedule)
makes that pane current while it still shows its Thread, and opens only if
that Thread is then the current one; otherwise nothing changes.

A pointer press starting on a tab does not enter the pane. Only the tab
click selects it; a press without a click leaves the current pane and address
unchanged. Keyboard focus and presses on other controls still enter the pane.

The local arrangement lays out projected pane rectangles and dividers as direct
siblings in column order. Retained Threads keep their host while a column
stacks or a strip folds. The inspector stays in the same DOM place and
split opening focuses the new composer or its selected tab while it loads.

A known startup failure uses the existing status text and Work detail (#710).
The exact cancel target keeps its ordinary refusal slot; an accepted-answer
outcome does not replace the History message or add a notice.

Placed inspector Apps follow the layout Region, never a pane key or a Thread
binding (#717). Selection can replace the built-in pages or hide the inspector
without detaching its App. Do not move an existing iframe or keep a second copy.
At compact widths the existing WorkSheet owns modal visibility and focus;
its closed dialog retains the placement without moving the iframe (#718).
Crossing the dock/sheet breakpoint may end the session. Outputs image previews
reach the selected pane’s existing image viewer; they do not own another one.
