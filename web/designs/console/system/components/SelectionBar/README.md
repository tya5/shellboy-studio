# SelectionBar

- **Use for:** Show a Thread selection total and available owner actions while a selection exists.
- **Do not use for:** Use the row Menu for single-target actions. The sidebar Delete action uses the owner's atomic exact-set operation; never fall back to single deletes.
- **Why:** Counts, affected descendants and explicit confirmation keep the scope of consequential actions visible.
- **Source:** [Studio sidebar selection design](../../../../../../docs/design/branches-threads.md#sidebar-thread-actions)

Stays at the top of the sidebar below search and filters while Threads are selected. The toolbar reports the selection count; direct actions are real owner operations, while Include descendants belongs in the shared overflow Menu. Keep destructive selection review in its dedicated confirmation dialog.

The toolbar is a full-width row below sidebar search and filters, with space-4 block and space-8 inline padding, space-8 gaps, and a line separator instead of a card. Icon actions are ghost buttons, with size-touch targets at phone widths.

Styles are colocated in `system/components/SelectionBar/style.css`.

Styles: style.css in this directory

For sidebar selection (#209), Archive and Delete are ghost icon actions, Include descendants is a checked item in the shared row Menu, and Close is the `settings.close` Icon action (#640), like every close in the product (#660). Delete opens ThreadDeleteDialog. The trigger’s `data-row-menu-owner` scope provides keyboard Tab exit to the next toolbar control (WAI-ARIA APG menu-button pattern).
