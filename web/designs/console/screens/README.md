# Screen-owned thread list focus

The sidebar's `.side-list` is the row-list
boundaries; filters, toolbars, and selection actions are outside them. Each list has one
total focusin handler: focus on a row records its stable link id; focus on any other
control inside the list clears the claim. Focusout to outside also clears it. It also retains each row's
position in current order. If a claimed row disappears, the list focuses the row now at
that position, or the previous row at the end, or the list heading. If the user moved
focus outside, there is no claim to recover.

For dialog dismissal, the list resolves the target id at dismissal time: return to its
link if present, else the row at the retained position (or previous at the end), else
the heading. This covers Cancel when the target row is removed while the dialog is
open. The delete request's later completion never changes dialog or focus.

ConversationItems renders live rows at the insertion point supplied by the conversation plan. It does not infer an input boundary or a terminal outcome from render order.

## Top-level Settings (#353)

Settings stays in the application frame. Keep the existing app header, the
Settings heading in SectionNav, and the active pane's title. Do not repeat
Settings and the section name in a SubView breadcrumb or add a Close control.
Leave through the desktop sidebar or the phone bottom navigation. The existing
Escape shortcut still returns to Conversation; it ignores IME composition and
already-handled key events. See the [Settings mock](../../../mocks/studio-353/README.md).

The Settings popover's "All settings" is navigation to a route, so it is a plain `.nav-link`
(accent text, underline on hover), not a framed button (#640, Button README "Do not use for").

## Conversation Analytics and Settings

The selected Thread's Analytics panel reads ungrouped `usage.get` facts and at most
three recent `compact.list` records only while the panel is visible, expanded, on the
Analytics tab, and not drilled into a detail. The panel wrapper remains mounted when
hidden, but the observer is removed then, cancelling both reads and its change/resync
subscription. One change/resync subscription coalesces a follow-up pair while a read
is in flight. The tab also works in the phone sheet. `thread.get` supplies bounded
context facts, not usage totals.

The sidebar `.side-list` is a zero-inline-padding row boundary. Bands and rows fill that boundary and own their shared-token content insets; do not bleed individual rows or headers beyond the container.

## Resources Memory

The cache list omits caches reported unavailable because there is no terminal-UI cache owner. There is no placeholder or note, and the cache section is omitted when no rows remain. Other unavailable caches keep their normal unavailable row.

The Memory screen treats a typed capacity refusal as an owner-busy result. It reuses the existing header action for a Memory-only Retry; retry is manual and is never automatic. Ordinary Refresh keeps the existing paired Memory and bridge reads.

Thread Settings uses the selected handle’s saved settings. The committed
`thread.set` answer of a row that `detail_revision` covers (the five overrides and
the working folder) goes to that same owner by revision, so the new value shows
without waiting for a change/resync read; an older read never replaces it, and an
answer whose revision is not newer is dropped (a Core before #719 does not advance
it for a folder change, so that row waits for the readback there). The title is a summary field: the header
and the Settings title row both show it from the canonical row, which the summary
after-image updates.
While that answer is newer than the detail read, its effective values show the inherited default.
Undo restores the observed raw field only while the saved value still matches. The title
row cannot Undo because Core publishes the display title, not its raw override.

## Conversation status announcements (#121)

The visible conversation status keeps its live elapsed-time display, but is not itself a live region. A separate polite, atomic status announces only the current state/activity label; do not include elapsed time, running descriptions, or other ticking values in it. Follow the WAI-ARIA APG [Status Message Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/status/) and use it for meaningful state transitions, not continuously changing measurements.

## Shell output actions (#161)

The inline shell step and Activity detail share one output-actions toolbar for Copy, Wrap lines, and Formatted. Keep the inline output title and Open execution details action at the inline placement only; do not add a second text-button toolbar. Use these controls only alongside retained shell output, or a delegated agent tool's saved result (Studio #571), not as a generic log toolbar.

A delegated agent's tool call (an external agent Thread) uses the same inline step: the row text is the call's own description, else its main argument, else the tool name (Core #729 `display`); it is completed once its `tool_result` is saved and shows no exit code it never had. Opening it reads that result node through `history.read` into the same output box, and reads the full command from Core's display outline of the saved call node the same way: the row's argument excerpt is cut at 80 characters, so while that read is in flight the command slot shows the same pending treatment as the output box, the full command then fills it in place with Copy, and only a failed read shows the excerpt with its note and no Copy. A shell's truncated command uses the same slot. It has no shell to stop and no Activity execution detail, so it offers no Open execution details action.

## Conversation stop controls (#160)

The Composer's single Stop model action appears only with the existing model-working signal and a current Turn ID; it calls `turn.interrupt` and never stops shells. Stop everything belongs to the Activity Running section, is shown when `threadControls` names the Thread's Run (its execution image, else `thread.get`; the sidebar menu's Stop and the status row's Retry read the same projection), captures that ID and its opener at press time, and uses the existing WorkSheet alertdialog before calling `run.stop`. Owner refusals appear in the existing status notice; the next owner hint updates the controls. Do not move Run stop back into the Composer or replace shell-row Stop/Background actions.


### Analytics

The desktop menu and phone sheet use the same grouped section navigation as Settings: Usage (Overview, Tokens, Compaction, By Thread), then Resources (Storage, Memory, Index). Grouping does not change section links or the saved section.

Usage rates and rankings use known values, mark lower bounds per period or Thread, and count excluded unknown-usage requests. Token headlines and chart axes use compact units; exact values remain in titles and the chart data table. Do not blank a whole ranking or chart because another request lacks usage. Details lists only positive owner-reported exclusions; it does not print zeroes for counts the owner omitted.

## Analytics period controls (#188)

Overview, Tokens, Compaction, and By Thread share one captured period. The
24-hour choice uses hourly buckets in Overview and the same half-open window
for daily totals, Thread totals, and Compaction history. A hint or Refresh
advances the read epoch; only a rolling period recaptures its bounds. Only the
readers for the open section run, and rows from an old epoch (or an old
Compaction Thread selection) are not displayed. Storage, Memory, and Index
have no period controls.

## Apps

The Apps list is scoped to the selected Thread when one is selected; without a
selected Thread it lists apps from non-archived Threads and identifies each owner.
Show more continues the paged list. Open app tabs, including named instances, stay
mounted when navigating to another Studio view; use the app tabs to switch or close
an instance. New App requests start with the selected Thread's working folder,
when available. Type a path or use the shared Core folder picker when browsing
is available; a folder is required before review.
A portable link that resolves after focus has moved still shows its App in the
pressing pane. If moving the App removes the current pane, the arrangement
chooses the surviving current pane. An address request for an already open
App is consumed without adding a second document or restarting its frame.

## Inbox

At desktop width the list and one question stand side by side. At phone width they take turns (#756): the list
alone, without a marked row, or one question alone under `SidePanelBack`. The history entry, and nothing else, says
which question is open: a question to the person by its address, a read-only row or a row of another Core by the
entry's own state (`routeEntryState`), which also names the row that opened it from the list; the next question in its
place keeps that row. `InboxView` works out the open question once per render: its row, its list, its status and whether
it stands alone. Only a complete list without the row ends the entry; the first pages alone show `Partial` with that
list's own Show more. Another data directory ends it too: the model puts `#/inbox` in its place, as does an endpoint or
grant that is no longer the connected one. The list's own first selection is never an open question.

Back steps back when the list opened the question, and otherwise puts the list in its place. Only the accepted
outcome of the person's own answer or withdrawal makes the same movement, and only in the visit it was sent from, when it
was pressed on a question that stood alone; the width at the outcome decides nothing. A question that somebody else closes
stays with its status. `useInboxTurns` owns the list's position and the focus, by two rules. A return goes to the row that
opened the question, or after the person's own answer to the row now at exactly the answered one's place; without one, to
the heading. Recovery serves only a control that goes with the focus on it: Back on a question, in the list the row now in
its place or the one before. A list's failure and Retry stand under the question
they block as a Notice, so they never move it.

## Activity panel

Activity sections appear in this order: Running, pending deliveries, Services,
Schedules, then Context commands. Each section remains visible when empty;
Possessions is a separate panel tab. Run stop is in Running when the selected
Thread exposes a Run ID. The Activity tab is available in the phone sheet. The Activity badge counts the same Running and Pending deliveries rows; a partial cut shows a lower bound. A tab badge never shows a zero, so never `0+` (PanelTabs).
Pending deliveries explains an unavailable initial read. The Info tab explains a failed Summary usage refresh without hiding previously accepted values.
The Info tab only shows an empty Recent compactions state when the accepted owner result proves it.

Pending detail displays a local Cancel refusal directly; an RPC failure retains its action context.

## Sidebar filters

Search and filter controls sit above the `.side-list`. Filters include Awaiting you
and, when supported, directory and tag choices; active filters appear as removable
chips. Awaiting you flattens the list and hides Pinned and Archived bands while it
is active. Pinned and All start expanded; Archived starts collapsed. An accepted live pin appears once, in Pinned only, even if a parent page also contains it. All's top-level rows are the roots read (`roots: true`), so a child shows only under its parent and a child of a pinned parent is never in All (#587). All preserves the relative creation order of the remaining rows.

### Section read states (#202)

Pending deliveries reports an unavailable initial read; Summary usage reports a refresh failure beside retained values.

Use `Section` for a titled Activity list. Pass the read resource (`value`,
`loading`, `error`) and the actual connection state. The section chooses the notice:

- First load: no value yet; show loading while the read runs.
- Value: show the settled rows and count.
- Empty: paged sections use `emptyAllowed` from their read projection.
- Refresh in flight: keep the last rows, count, and accepted empty caption.
  `panelPageState` uses PageRun's `emptyAllowed` without gating it on request
  activity. Do not reconstruct emptiness from retained rows, coverage or cursor fields.
- Disconnected: keep the accepted rows, count, and accepted empty caption.
- Refresh failed: keep the accepted rows and show the failure instead of a
  settled-empty caption.

Read-backed empty lines (#303):

Recent compactions only shows empty when the accepted owner result proves it.

- Inbox (human, recipient directory, named requests), Apps catalogue, and
  Activity attachments, artifacts, replies, and context commands use PageRun's
  `complete`, written only with an accepted page cut. A refresh cannot
  switch Inbox from its empty line back to the provisional You section.
- Activity work, services and schedules use the accepted published resource in
  `Section`; Core Settings uses its instance-matched Core work cut. None
  gates a previously published empty result on refresh flags.
- Sidebar picks the accepted Thread list and continuation; conversation uses
  the scoped ready history window. No selected Thread is an input state,
  not a read-backed empty result.
- Analytics uses bounded walk results, not inferred row absence. Rolling
  replacement publishes only a completed walk; period changes are new scopes.
  Capped or incomplete usage walks do not establish an empty result.
- Model pickers are scoped to their open catalogue and local search; a
  no-match line is not evidence of an empty owner-wide model list.

An explicit Show more operation has its own pending state. Read identity, mutation
fences, and continuation validity are not display states.

PageRun (#436) publishes the final admitted page's optional owner-proved
coverage in the same accepted cut as its rows. It stays unset for loaders
that do not supply it. Continuation remains separate: a capped enrolled
Inbox cut may have no local continuation and still publish only a lower bound.

Apps uses the same PageRun owner: a hint queues a rebuild without retiring an
admitted read. Show more consumes the accepted cut before queued hints. Explicit
Refresh requests page one; confirmed instance changes rebuild the displayed
prefix. Closing the view or changing its Thread or owner retires the old scope.

## Conversation viewport updates (#208)

Render the accepted history range and its total together. Discovering another
history window must not change the visible range or its height before the
replacement is accepted. The viewport measures live and saved rows by key;
unmeasured rows use the existing fallback height so measuring a growing row
cannot shrink unrelated spacers. Real removal, navigation, and user scrolling
still change the range normally.


## Thread child paging (#259)

All, Pins, and Archive each build a separate tree from that band's accepted top-level read (the roots read for All and Archive, the pin read for Pins) and its accepted parent-scoped `thread.list` pages. Sidebar expansion demand is derived from the same visible preorder rows used to render; closed bands and descendants hidden by a collapsed ancestor do not own reads. Handles reconcile by `(band, parent)` so unchanged visible branches retain their accepted prefix and leases. Core's `has_children` is scoped by each list's archive mode; it controls an uncounted fold until descendant count evidence arrives.

A parent continuation appears after the last visible row in its branch as a `role=treeitem` at the direct-child level. It participates in SidebarTree's roving focus and arrow-key model; it is not a separate tabbable control beneath the tree.

## Thread children sidebar (#259)

Each band is built from its own accepted root membership and accepted parent-page rows. One visible-branch projection emits the rendered occurrences, branch-end loading/continuation treeitems, and demanded parent reads; closed bands and collapsed ancestors emit no demand. Reconcile reads by data-owner instance, parent ID, and archive scope so expansion uses the accepted unarchived pages while Archive remains independent. Keep `has_children` from the accepted row for that page; never splice it from the shared exact-summary map. The child continuation is the last treeitem in its visible branch and uses the APG tree arrow model, then focuses the first newly accepted child after activation. Do not add recursive prefetch or a separate `.side-note` for child continuation.

Core Settings keeps its existing status watch and launcher controls. A pending
external Stop and its refusal belong to the owner publication that admitted it;
a replacement owner stays actionable. Share key submission settles the form,
while the existing config readback alone confirms stored-key availability.

Settings connection removal uses the existing guarded config unset after explicit
confirmation. The guarded write result closes the dialog on success; the
ordinary owner refresh changes the row. Close or Escape dismisses the modal
without cancelling or repeating the write.
The row action stays a ghost button; the final action uses the
Button destructive token. The running-use refusal is Core's decision
([validation](https://github.com/tya5/shellboy/blob/5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c/src/config_edit.rs#L874-L887));
change the default separately, or change the embedding connection and restart
([default change](https://github.com/tya5/shellboy/blob/5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c/docs/guides/configuration.md#L170-L174),
[embedding restart](https://github.com/tya5/shellboy/blob/5e8fdd1d4addd8d731bd5a8dbc7a751c6a58f63c/docs/guides/configuration.md#L149-L152)).

## Right-panel tab counts (#308)

Received and Outgoing requests count the same accepted directional `ReplyPages` cut as their rows, never `thread.get.pending_replies`. An incomplete cut contributes a lower bound; a first or failed read without a cut contributes no badge. A refresh keeps the previous cut. Activity already counts its Running and Pending rows from the same work projection used by the body; its other sections are not included in that count. Possessions, Analytics, and Thread Settings have no tab counts.

### Phone Conversation actions (#354)

The phone Conversation header opens the same right-panel sheet and regains focus when it closes. Compact desktop retains the footer, and wide desktop retains the dock. A saved message opens the same Branch or Rewind destination through the shared row menu on phones and the inline link on desktop. Copy and branch marks keep their existing placement and eligibility.

`useConversationPanel` projects a single panel value from the CSS-backed frame and the admitted and requested Thread IDs. A sheet mounts one opener in its assigned slot; only the open value carries the required Close and focus-return actions. App still owns the Thread-scoped open intent and the existing owners retain panel data and desktop preferences.

Apps uses the shared SectionNav phone slot in the list head or open-app toolbar (#387). Keep the iframe outside the toolbar and mounted across view changes.

## Setup Embeddings (#511)

When compatibility blocks Turn on, the connection diagnostic and the action blocker render the same reason. The connection diagnostic stays visible during Turn off; the action blocker can show the pending write instead. The chosen connection name is a code slot, not part of a Markdown string.
