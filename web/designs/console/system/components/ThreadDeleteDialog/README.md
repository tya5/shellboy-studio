# ThreadDeleteDialog

- **Use for:** Confirm an exact single-Thread or selected-set delete preview in a modal alert dialog with Cancel initially focused.
- **Do not use for:** Use Menu for the action trigger; use a ghost action in SelectionBar for a selected set; do not use this for generic notices.
- **Why:** The preview and unchanged marker fail closed; preventing outside dismissal and restoring the row focus keeps the destructive action deliberate.
- **Source:** [WAI-ARIA APG Alert Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/); [Radix Alert Dialog](https://www.radix-ui.com/primitives/docs/components/alert-dialog)

A modal alert dialog for the exact singleton-delete preview and confirmation. The
screen supplies the target thread id and an id-based getter for its row link. The
sheet invokes that getter at dismissal, after closing; Cancel therefore returns to
the still-present row link. Delete closes synchronously before starting the request.
The request result updates only the notice and never moves focus.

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

Styles: style.css in this directory

For a selected set (#36), one atomic request is sent; while it runs the close control reads
Close and still closes the sheet (#635). A failure that arrives once the sheet closed goes to
its target's owner (the band for the sidebar selection, the Large Threads review's error there),
and an accepted delete still removes its rows. It re-reads the exact set when its selection or saved owner targets
change and never commits a refreshed preview automatically. It displays the
requested IDs, per-target blockers and scheduled stops. Cancel returns focus
to the selection bar Delete control or the sidebar heading if it is gone.

The set preview aligns with the sheet content edge, with `space-8` between
Threads, `space-4` between related lines, and a `space-12` inset for Run and
scheduled-execution lists. IDs use `type-code`.

Owner lifetime: the accepted-owner transition retires the shared Thread action controller before exposing the replacement. Submit through that controller; any follow-on operation must also be admitted by it. Retirement discards local intent and late receipts, not mutations already sent to Core. The Console remains mounted. If focus was inside the retired action surface, return it to its surviving opener or the Thread list.

Trim uses the same alert-dialog treatment for its exact preview: a descriptive warning, compact-footer Cancel initially focused, and a `stop-confirm` footer action. Cancel returns to the surviving Thread menu opener or Conversation fallback. Trim keeps the Thread, so it shows the accepted cleanup receipt in place; never auto-confirm on refresh, export, or an Ask reply. The exact node IDs are copyable; the displayed time interval is context, not an alternate selector.

A snapshot-based caller may remove its rows with `onAccepted` only after the same set selection settles on an accepted owner receipt. Preview, refusal, and uncertain completion do not remove rows.
 An optional `onMissing` reports a typed owner refusal only when the exact admitted selection contains a single ID; a multi-Thread refusal does not identify the missing Thread.
