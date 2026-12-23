# Sidebar Thread list

Core supplies creation order and opaque cursors for all three reads, including
when Awaiting you combines with search, tags, and directory. Ancestry determines
placement, not client arrival time. Status changes only the mark and child
summary, never row order. Show Pinned
first when the owner's pinned set is not empty. That set is its own read, `thread.list` with the `pin` tag (and the
applicable filters), walked in pages of 50 to its end into the same row cache
as the list, so a pin older than the loaded pages still shows. Tags on loaded
rows do not decide Pinned membership. Each pin is a top-level row of Pinned with
its descendants; a pinned Thread shows once, in Pinned only, also when its parent
is pinned. All is always present. Its top-level rows are Core's roots read
(`thread.list` with `roots: true`, Core #732): live Threads with no parent or an
archived parent, minus pinned Threads. Every other Thread shows only under its
parent, in the parent's band, so a child of a pinned parent is never in All and
loading more pages moves no row. A row whose own tags hold `pin` is pinned for All
too, so All never shows a pinned Thread before the pin read arrives or after it
fails (#587).

All is Core's default list (`archived: exclude`), so it shows no archived Thread;
the sidebar has no Include archived filter. Archive (#126) is the last band,
present when its read has rows or an owner continuation. An empty page with a
continuation is not the end of a band. It is its own read, `thread.list`
with `archived: "only"` and the applicable filters, in Core's created order
in pages of 50 with its own Show more, into the same row cache by ID, and with
`roots: true` like All: its top-level rows are archived Threads with no parent or a
live parent, and an archived child of an archived parent sits under it. An archived Thread shows only in
Archive: one row rule in the sidebar model drops every Thread with `archived_at`
from Pinned and All, so an archived child disappears from under its pinned or
ordinary parent and returns when un-archived. Archive and unarchive from a row
menu send `descendants: true`, so children follow their parent; a child that Core
later unarchives (it started new work) is a root in All while its parent stays
archived. An archived pin leaves Pinned
(its pin tag is kept) and shows in Archive. When All applies a new filter, the data layer retires the
previous Pinned and Archive results before either band rereads. Archive is
re-read on resync, a filter change, and a list hint
whose rows changed archive state, parent or a filtered field. Archive/unarchive
mutations are initiated from the sidebar selection bar or a row menu; the owner
event refreshes the same sidebar projections.

A band count is Threads: the band's top-level rows. It carries `+` while All or
Archive has a list continuation; the pin read walks to its end, so Pinned is exact. A row's question count carries `+` when
the owner marks it inexact (`awaiting_named_count_exact: false`). Never show a
lower bound as an exact number.

Do not group by directory, sort by client arrival time, or keep a second order
registry.

A heading uses ThreadGroup. A row uses ThreadItem on ListRow, with a separate
native navigation link, child disclosure, and row action button. The disclosure shows the Core-owned direct-child count and running mark for the
current archive scope, on both collapsed and open parents. Omit unknown totals;
never infer them from loaded descendants. Opening a parent acquires its own
child page; closed intermediate rows keep their children folded and each open
parent pages independently. Start children collapsed; selection highlights every
copy and opens its bands and ancestors.
Pinned and All start open; Archive starts closed. A single `sidebarClosedBands`
set stores closed bands and defaults to Archive when unset. Manual folds that
follow selection win; child folds are stored separately by band and row path. Left/Right on the parent link close/open
its children, and Down retains the row menu behavior described in row-actions.md.
On phone, reserve 44px for the action and keep it visible. Filters are arguments
on the existing Thread list, including directory. Show flat owner results in
All and only matching pinned roots with no descendants in Pinned while filtering.
Status and pin membership are projections of results
refreshed by existing list change and resync hints. The open filter menu uses the same hints to refresh the owner's paged tag and directory catalogs. Unread completion is a bold title (#64, ThreadItem README).

References: Orca sidebar (grouping and filters), shadcn/ui Sidebar (action spacing),
WAI-ARIA tree (disclosure keys) and Menu Button (row actions).
