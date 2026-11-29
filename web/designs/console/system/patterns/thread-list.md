# Sidebar Thread list

The pinned set is read completely. Pinned, All, and Archive rows use newest-first
`created_at` order whether filtered or not. Filtered owner queries may arrive in
updated order; Studio sorts the loaded band by creation time before projection. Ancestry determines
placement, not client arrival time. Status changes only the mark and child
summary, never row order. Awaiting you combines with query, tags, and directory;
Pinned, All, and Archive each apply the same filter. Show Pinned
first when the owner's pinned set is not empty. That set is its own read, `thread.list` with the `pin` tag (and the
applicable filters), walked in pages of 50 up to 1000 rows into the same row cache
as the list, so a pin older than the loaded pages still shows. Tags on loaded
rows do not decide membership. Each pin is a top-level row with all its listed
descendants, even under another pinned root. All is always present and shows
every listed Thread at its natural parent.

All is Core's default list (`archived: exclude`), so it shows no archived Thread;
the sidebar has no Include archived filter. Archive (#126) is the last band,
present when the owner has archived Threads. It is its own read, `thread.list`
with `archived: "only"` and the applicable filters, in pages of 50 with its own Show more
up to 1000 rows, into the same row cache by ID. It is built like All: an archived
child sits under its archived parent, and an archived child whose parent is not
archived is a root in Archive (no parent is guessed). An archived Thread shows only in
Archive: one row rule in the sidebar model drops every Thread with `archived_at`
from Pinned and All, so an archived child disappears from under its pinned or
ordinary parent and returns when un-archived. An archived pin leaves Pinned
(its pin tag is kept) and shows in Archive. Awaiting you filters Archive the same as
Pinned and All; the read uses the combined owner filter. Archive is re-read on resync, a filter change, and a list hint
whose rows changed archive state, parent or a filtered field. Archive/unarchive
mutations are initiated from the sidebar selection bar or a row menu; the owner
event refreshes the same sidebar projections.

A band count is Threads: pinned Threads for Pinned, listed rows for All and
Archive. It carries `+` when Core says more exist: a list continuation for All
or Archive, a pinned read stopped at its bound for Pinned. A row's question count carries `+` when
the owner marks it inexact (`awaiting_named_count_exact: false`). Never show a
lower bound as an exact number.

Do not group by directory, sort by client arrival time, or keep a second order
registry.

A heading uses ThreadGroup. A row uses ThreadItem on ListRow, with a separate
native navigation link, child disclosure, and row action button. The child count
counts loaded descendants, and opening the chip reveals all of them, even
through closed intermediate rows. Start children collapsed; selection highlights every copy and opens its bands and ancestors.
Pinned and All start open and store a close (`sidebarClosedGroups`); Archive starts
closed and stores an open (`sidebarOpenGroups`).
Manual folds that follow win and are stored by band and row path. Left/Right on the parent link close/open
its children, and Down retains the row menu behavior described in row-actions.md.
On phone, reserve 44px for the action and keep it visible. Filters are arguments
on the existing Thread list, including directory. Show flat owner results in
All and only matching pinned roots with no descendants in Pinned while filtering.
Status and pin membership are projections of results
refreshed by existing list change and resync hints. The open filter menu uses the same hints to refresh the owner's paged tag and directory catalogs. Unread completion is a bold title (#64, ThreadItem README).

References: Orca sidebar (grouping and filters), shadcn/ui Sidebar (action spacing),
WAI-ARIA tree (disclosure keys) and Menu Button (row actions).
