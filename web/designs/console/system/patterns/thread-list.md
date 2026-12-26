# Sidebar Thread list

Core supplies creation order and opaque cursors for all three reads, including
when Awaiting you combines with search, tags, and directory. Ancestry determines
placement, not client arrival time. Status changes only the mark and child
summary, never row order. Show Pinned
first when the owner's pinned set is not empty. That set is its own read, `thread.list` with the `pin` tag (and the
applicable filters), walked in pages of 50 to its end into the same row cache
as the list, so a pin older than the loaded pages still shows. Each pin is a
top-level row of Pinned with its descendants; a pinned Thread shows once, in
Pinned only, also when its parent is pinned. All is always present. Its top-level
rows are Core's roots read (`thread.list` with `roots: true`, Core #732): live
Threads with no parent or an archived or deleted parent, minus pinned Threads.
Every other Thread shows only under its parent, in the parent's band, so a child
of a pinned parent is never in All and loading more pages moves no row (#587).
Pinned or not is one fact, the accepted pin set: a row stays in All until a pin
set that holds it is accepted, and returns when a set without it is accepted.
Before the first pin set of the current filter, the row's own `pin` tag decides.
While a filter or search is active the list is flat and reads no roots.

A roots read may take several requests: Core examines at most 200 Threads per
request, so a page may be short or empty and still carry a cursor. A first read
or Show more goes on until it has a page of rows or the cursor ends. A reread of
a band that had a cursor goes on until it reaches the last row shown before (or
the cursor ends), each request asking for the shown rows it has not had yet, by
ID, so a new child never pushes a shown row out and a reread never lengthens the
list by itself. A reread of a complete band goes on until the cursor ends, so a
Thread archived or unarchived older than every row still arrives and the band
stays complete. After a move to another data directory the read is a first read.
The read is accepted in
one step. A change during it neither discards nor replaces it: it is accepted, then
one read follows for all that came meanwhile. A failed request accepts nothing of
the read; the shown rows stay and the band shows Retry. A row change that moves no
Thread (every changed row held current, with the parent and archive state it had)
replaces the rows where they are and reads nothing; any other change rereads the
band. The pin set is read the same way, always to its end, and a failed pin read
shows its error line with Retry (#587).

One change can move a Thread in more than one band (unarchiving a pinned Thread,
moving one under an open parent, archiving a pinned parent). The bands it rereads
are one round, and while the round runs every band keeps the places it shows:
which rows, under which parent, the fold and Show more. Titles, states, times,
marks, errors and Retry stay live. When the last read of the round ends, every
accepted place moves at once, so a row is never shown twice or missing for the
time between two replies. A band whose read failed keeps its rows and Retry while
the others move. A change during a round goes to the one round that follows. The
person's own act (Show more, a filter, opening or closing a parent, Retry) and a
lost connection end the hold at once; a first read is never held (#614).

All is Core's default list (`archived: exclude`), so it shows no archived Thread;
the sidebar has no Include archived filter. Archive (#126) is the last band,
present when its read has rows or an owner continuation. An empty page with a
continuation is not the end of a band. It is its own read, `thread.list`
with `archived: "only"` and the applicable filters, in Core's created order
in pages of 50 with its own Show more, into the same row cache by ID, and with
`roots: true` like All: its top-level rows are archived Threads with no parent or
a live or deleted parent, and an archived child of an archived parent sits under
it (no parent is guessed). An archived Thread shows only in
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
lower bound as an exact number. A folded parent's awaiting mark counts a question
of any descendant whose chain of parents is known from the sidebar's rows, the
open Thread's ancestry and the awaiting rows. An unknown link ends the walk, and so
does a link the band does not show under its parent (archived differently, or
pinned): a parent marks only what opening it can show. Awaiting you lists the
Thread in any case (#587).

A Conversation route without a Thread opens the sidebar's first Thread once the
bands can answer: the pin set of the current filter is accepted or failed (an
owner without `thread.tags` has an accepted, empty one) and All is accepted; Archive
counts only when All is complete and has no row, pinned rows included: rows that
are all pinned while the pin read failed give no answer until its Retry. Until then the main area shows
the History's loading blocks, not the empty state, and a later answer never
replaces the Thread that is open (#587).

Do not group by directory, sort by client arrival time, or keep a second order
registry.

One component draws every owner's Thread list in the sidebar: `OwnerThreadList` (Studio issue 654). This Studio's list,
the enrolled Studio's list and each machine's rows in Needs you are one value each, made by that owner's adapter from its
accepted facts; the adapter returns data, never markup, and the component never knows which owner it draws. A missing
capability (the enrolled Studio's row menu, selection and pin; children for an older peer that does not read trees) takes
its control away and keeps its column. The enrolled Studio shows what its reads return: All with roots and children from a
peer that reads trees (no Pinned or Archived band, no filter), a flat All from an older one. Its list has no permanent
Refresh: the change stream keeps it current, and a failed read offers the same Retry in the same place as this Studio's.
Sidebar composition does not use Section. The levels follow [ThreadGroup](../components/ThreadGroup/README.md) form A.

A heading uses ThreadGroup. A row uses ThreadItem on ListRow, with a separate
native navigation link, child disclosure, and row action button. The disclosure shows the Core-owned direct-child count and running mark for the
current archive scope, on both collapsed and open parents. Omit unknown totals;
never infer them from loaded descendants. Opening a parent acquires its own
child page; closed intermediate rows keep their children folded and each open
parent pages independently. Start children collapsed; selection highlights every
copy and opens its bands and ancestors. The ancestry comes from rows the sidebar
reads hold, and an ancestor outside them is read by ID (`thread_ids`), one level at
a time, while that Thread is open; it only reveals and never places a row (#587).
Pinned and All start open; Archive starts closed. A single `sidebarClosedBands`
set stores closed bands and defaults to Archive when unset. Manual folds that
follow selection win; child folds are stored separately by band and row path. Left/Right on the parent link close/open
its children, and Down retains the row menu behavior described in row-actions.md.
On phone, reserve 44px for the action and keep it visible. Filters are arguments
on the existing Thread list, including directory. Show flat owner results in
All and only matching pinned roots with no descendants in Pinned while filtering.
Status and pin membership are projections of results
refreshed by existing list change and resync hints. The open filter menu uses the same hints to refresh the owner's paged tag and directory catalogs. Unread completion is a bold title (#64, ThreadItem README). The mark starts from the first fact this tab accepts about a Thread (a list row, a read by ID or a change's row image), so a child under a folded parent is marked when its run starts and ends while the tab is open; a start and an end merged into one change, or an end while no tab was open, count as read at the first look (#587).

References: Orca sidebar (grouping and filters), shadcn/ui Sidebar (action spacing),
WAI-ARIA tree (disclosure keys) and Menu Button (row actions).
