# ChoiceList

- **Use for:** Choose one service or model from a short radio group with room for notes.
- **Do not use for:** Use ButtonGroup for two to four short options without notes; use Check for a standalone yes/no choice.
- **Why:** The visible group label and a unique native radio name preserve one selection per group, even when two groups have the same label.
- **Source:** 出典なし（この Studio で決めた）

A short radio group for choosing one service or model. The visible group label is its
accessible label; the native radio `name` is generated independently for each
instance, so same-labeled groups in one form do not share selection. Use ButtonGroup
for two to four short options without notes.

The group follows native radio semantics: options with the same `name` form one
selection set, so never use the display label as that value.

Options keep their natural height, so a note that wraps is never clipped. A short fixed list, such as the services, shows every option. Pass `scroll` only for a long list, such as models: it caps the list height and scrolls it instead of shrinking rows.

Styles are colocated in `system/components/ChoiceList/style.css`.

Styles: style.css in this directory

A required form group can pass `required` to native radios and disable them while submitting.

**Pictures (#743).** A choice may carry a `picture`. Then the choices stand side by side, two to four of them, each with its picture above its row: use this only when the choices differ in how they look, never for choices told apart by words. Pressing the picture enlarges it and never chooses; the row under it chooses. The picture box has its fixed height (`size-choice-picture`, `size-choice-picture-narrow` at phone width) from the first frame, so the rows and the buttons below do not move while a picture loads or fails. Give every choice a picture or none.
