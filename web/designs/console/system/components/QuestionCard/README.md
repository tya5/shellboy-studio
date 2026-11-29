# QuestionCard

- **Use for:** Present one pending model question with the Thread and its answer or withdrawal controls where available.
- **Do not use for:** Use QuestionItem for a compact list entry and Composer for a new message.
- **Why:** A separate card keeps the exact question and reply actions together; the caller can disable submission while busy.
- **Source:** 出典なし（この Studio で決めた）

Use the optional `heading` for request parties. Provide `label` only for a distinct label, not a repeated party name. Pass `readOnlyNote` for a neutral card without an answer box or withdrawal controls.

Styles are colocated in `system/components/QuestionCard/style.css`.

Styles: style.css in this directory

A caller-owned in-flight operation can disable answer submission through `busy`.

`waitingWord` names the awaiting mark beside the label. Pass it only when the question waits for the person (StatusMark: the awaiting mark means a person needs to answer). A reply this Thread owes another Thread (the right panel's Reply needed) passes no `waitingWord` and shows no mark; its label is the tab name.

A status mark beside the question label follows [Icon alignment](../Icon/README.md); the question body is not part of the pair.
