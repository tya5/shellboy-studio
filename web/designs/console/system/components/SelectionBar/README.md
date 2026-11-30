# SelectionBar

- **Use for:** Show a Thread selection total and available owner actions while a selection exists.
- **Do not use for:** Use the row Menu for single-target actions. The sidebar Delete action uses the owner's atomic exact-set operation; never fall back to single deletes.
- **Why:** Counts, affected descendants and explicit confirmation keep the scope of consequential actions visible.
- **Source:** [Studio sidebar selection design](../../../../../../docs/design/branches-threads.md#sidebar-thread-actions)

Stays at the top of the list while something is chosen, and states how many, including descendants the action would also touch. Actions are real owner operations only. An action that can't be undone in one step needs a second press.

The toolbar is a full-width row below sidebar search and filters, with space-4 block and space-8 inline padding, space-8 gaps, and a line separator instead of a card. Icon actions are ghost buttons, with size-touch targets at phone widths.

Styles are colocated in `system/components/SelectionBar/style.css`.

Styles: style.css in this directory

For sidebar deletion (#36), show the explicit count and ghost Delete/Close actions
in selection mode. There is no descendant option; Delete opens ThreadDeleteDialog.
