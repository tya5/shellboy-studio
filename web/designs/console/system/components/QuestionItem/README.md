# QuestionItem

- **Use for:** Show one pending question's Thread, age and text in an Awaiting you list and open its QuestionCard.
- **Do not use for:** Use QuestionCard to answer, not QuestionItem; use ThreadItem for ordinary Thread navigation.
- **Why:** A compact row is scannable and leaves the answer controls to the selected question.
- **Source:** 出典なし（この Studio で決めた）

One question in the Awaiting you list: Thread title, age and the question. The current one takes the `wait` ground beside its card; the phone's Inbox shows no card beside the list, so no row is current there (#756). It opens the QuestionCard.

Styles are colocated in `system/components/QuestionItem/style.css`.

Use `buttonRef` only to let the caller focus the row after an explicit press. Do not use it to move focus on mount, on arrival by a link, or on a list update.

The `age` slot is noninteractive metadata. A live child owns its own clock subscription; the row does not subscribe.

Styles: style.css in this directory

Keep accepted questions visible while their owner is unavailable, blocked in place: `blockedBy` names the element that says why (the enrolled Inbox heading's state mark, #608). The row is `aria-disabled`, keeps its focus and does nothing when pressed.

Keep the accepted pending count separate from the title, with a fixed lane beside the age.

The count and the age sit on the title baseline (#570). The title keeps its position; only the question text below carries the top margin, so the age is no longer pushed down by it; a row with an age keeps its previous height through the line's own bottom padding.
