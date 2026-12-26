# ThreadDeleteDialog

- **Use for:** Confirm an exact single-Thread or selected-set delete preview in a modal alert dialog with Cancel initially focused.
- **Do not use for:** Use Menu for the action trigger; use a ghost action in SelectionBar for a selected set; do not use this for generic notices.
- **Why:** The preview and unchanged marker fail closed; preventing outside dismissal and restoring the row focus keeps the destructive action deliberate.
- **Source:** [WAI-ARIA APG Alert Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/); [Radix Alert Dialog](https://www.radix-ui.com/primitives/docs/components/alert-dialog)

A modal alert dialog for the exact singleton-delete preview and confirmation. The
screen supplies the target thread id and an id-based getter for its row link. The
sheet invokes that getter at dismissal, after closing; Cancel therefore returns to
the still-present row link. The sheet is built from the WorkSheet sheet parts (#640): its title
says the act (Delete Thread, Delete selected Threads), its first fact names the Thread by its name
and the short ID (first 8 characters, as Apps, Branches and Analytics show it), then the surviving
child Threads and the Running and Stopping Runs, then one sentence on what happens, which says that
it cannot be undone. A single delete sends `descendants: false`, so every child survives and only
that row is shown. Cancel and the delete sit in the footer: Cancel, then a `stop-confirm`
confirmation, drawn held until the preview allows it; the heading's close icon always closes.
A refusal is the sheet's outcome, a bad Notice directly above the footer. The sheet draws nothing
in the body while the first preview is read. Delete closes synchronously before starting the
request. The request result updates only the notice and never moves focus.
A preview read neither clears nor writes the page band.

When a row is removed, the list that renders it owns focus recovery while it still
holds a focus claim for that row. The claim is set on row focus and cleared when focus
leaves the list; if the claimed row disappears, the list advances to the next row link
or its heading. This also covers archive and filter removals.

It uses `role="alertdialog"`, ties the heading and concise confirmation text through
`aria-labelledby`/`aria-describedby`, and focuses the system Button Cancel control on
open. Outside pointer dismissal is disabled. Escape remains a cancellation path.
Modal focus is contained and app scroll boundaries are locked while open.

Preview and confirmation policy remains fail-closed: confirmation requires
`deletable_now` and the exact `preview_marker`, passed unchanged. This follows Radix
`alert-dialog` and WAI-ARIA APG Alert Dialog.

References from the Reviewer audit: Radix `alert-dialog:117` (outside dismissal
blocked), `alert-dialog:109,115` (initial Cancel focus), and WAI-ARIA APG Alert
Dialog pattern.

Styles: none of its own; the WorkSheet sheet parts draw it.

For a selected set (#36), one atomic request is sent from the same footer confirmation; while it
runs that confirmation is `running`, Cancel keeps its word and stands `running` beside it, and the
heading's close icon still closes the sheet (#640, replacing #635's "reads Close"). A failure that arrives once the sheet closed goes to its target's owner (the band for the
sidebar selection, the Large Threads review's error there). The caller captures that reporter
at confirmation; Large Threads does not claim the band. An accepted delete still removes
its rows, whenever it arrives. It re-reads the exact set when its selection or saved owner targets
change and never commits a refreshed preview automatically: the shown list stays until the next
preview replaces it, and only that new preview can be confirmed (#640). Rows of Threads that left
the target (deleted, or unselected) go at once; the remaining rows stay until that preview.

Each opening of the review is its own sheet (WorkSheet README). An accepted delete always takes
its Threads out of the selection, but ends only the opening that sent it; a newer opening over
the remaining Threads stays open and reads its preview again. While a set delete sent from any
earlier sheet runs, a newer sheet's confirmation is `unavailable`; the owner's Thread action scope
holds that delete, so closing the sheet or its selection (Large Threads closes it on every dismiss)
does not end the hold, only the delete's own settlement does. Its facts are each requested
Thread by its name and short ID, then the Running and Stopping Runs and, only when there are any,
the scheduled executions it stops, summed over the set. Opened from Large Threads, where the person decides on space, its effect sentence also says that shared History makes the measured total not the amount returned to disk (#671). Cancel returns focus
to the selection bar Delete control or the sidebar heading if it is gone.

Owner lifetime: the accepted-owner transition retires the shared Thread action controller before exposing the replacement. Submit through that controller; any follow-on operation must also be admitted by it. Retirement discards local intent and late receipts, not mutations already sent to Core. The Console remains mounted. If focus was inside the retired action surface, return it to its surviving opener or the Thread list.

Trim uses the same alert-dialog treatment for its exact preview: facts, one sentence on what happens, its options (export, copy the original IDs, extract knowledge) as described rows with a trailing action, footer Cancel initially focused, and a `stop-confirm` footer action. While a sent Trim runs, its facts and options stay in place, held. Cancel returns to the surviving Thread menu opener or Conversation fallback. Trim keeps the Thread, so it shows the accepted cleanup receipt in place; never auto-confirm on refresh, export, or an Ask reply. The exact node IDs are copyable; the displayed time interval is context, not an alternate selector.

A snapshot-based caller may remove its rows with `onAccepted` only after the same set selection settles on an accepted owner receipt. Preview, refusal, and uncertain completion do not remove rows.
 An optional `onMissing` reports a typed owner refusal only when the exact admitted selection contains a single ID; a multi-Thread refusal does not identify the missing Thread.
