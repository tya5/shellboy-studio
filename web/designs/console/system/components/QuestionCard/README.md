# QuestionCard

- **Use for:** Present one pending model question with the Thread and its answer or withdrawal controls where available.
- **Do not use for:** Use QuestionItem for a compact list entry and Composer for a new message.
- **Why:** A separate card keeps the exact question and reply actions together; the caller can disable submission while busy.
- **Source:** 出典なし（この Studio で決めた）

Use the optional `heading` for request parties. Provide `label` only for a distinct label, not a repeated party name. Pass `readOnly` or `readOnlyNote` for a card without an answer box. `extra` can still contain an independently qualified action.

Styles are colocated in `system/components/QuestionCard/style.css`.

Styles: style.css in this directory

A caller-owned operation of the card (`state` `running`) or a lost connection (`unavailable` by the connection status) blocks answer submission through `state`; a standing reason the person can act on is `reason`. It blocks Submit and Decline only; the answer fields stay editable and keep the focus, so the person keeps typing while the connection returns (Studio issue 602).

`waitingWord` names the awaiting mark. Pass it only when the question waits for the person. When both `waitingWord` and a distinct `label` are supplied, the mark sits beside the label. The right-panel request detail omits `label` because its Back action already names the tab. A request waiting for the person then shows the mark on its own. A request this Thread owes another Thread passes neither `label` nor `waitingWord` and shows no mark.

A status mark beside the question label follows [Icon alignment](../Icon/README.md); the question body is not part of the pair.

A saved answer schema replaces the textarea with native controls using Field, Check and ChoiceList (see [HTML forms](https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Forms)). The card holds only unsaved input, sends accept or decline through its existing action, and displays Core errors at the referenced field. Do not use for locally inferred reply acceptance.

Numeric fields distinguish a blank optional value from unfinished native number input. The latter shows a syntax error at the field; Core still decides range and integrality.

Typed mode requires the saved schema and active translator in one prop. The card owns the localized field labels and guidance. Date-time submission reads the native input, distinguishes incomplete input from an intentional clear, and sends an untouched default verbatim; an edit uses the time zone at the entered date, requiring an explicit choice between the two UTC offsets in an overlap and showing a field error for a gap.

Place the reason at the affected Answer or Withdraw action, keeping it focusable while blocked. Explain missing answer text at Answer only. A blocker shown elsewhere is named by an `unavailable` state's `by`, not repeated: in the Inbox a lost connection names the status bar's connection status and a failed question read names the list's failure, which carries Retry (at phone width it stands under the card, #756); while the owner's question read is in flight the list is `aria-busy` and the actions are `unavailable` and keep focus, without a sentence. A question read on its own (the Inbox's handed-off question) passes `aria-busy` to the card while that read runs, and its failure line, with Retry, follows the card; it blocks only that card (Studio issue 602). Every blocked action is `aria-disabled`, so a focused action keeps the focus through an owner restart. Use the card read-only note, not disabled controls, when the viewer has no answer action.

The free-text Answer action uses Button's `tooltipSlot` for the empty-draft reason (#707), so typing or deleting the first character moves neither the button nor the card. Hover, focus, or tap to see the reason without sending. A caller-supplied standing blocker takes precedence and keeps its visible caption at Answer without taking focus away; do not repeat it in a tooltip. Withdraw and the typed-answer controls keep their own standing reasons; send failures and read-only explanations stay in the card.

In an enrolled Inbox, place `QuestionItem` in the remote owner's question list
and show the accepted selection in `QuestionCard` with the shared waiting and answer labels.
Pass `draft` when the caller holds the question's draft (Studio issue 602): the
text, or the typed fields as the form holds them (a number field holds the text
typed so far). The card edits that draft and keeps nothing of its own, so the
answer outlives the card. A failure of the last send shows in `error` under the
same draft; there is no held answer, Try again or Discard. `draft.edit` returns
false when the caller refuses the edit (no room for another draft): the editor
stays as it was before the key press, and `draft.refused` shows on this card
until an edit is accepted.

The Decisions detail reads the Inbox-owned draft and action for the exact question ID; it does not start a second draft or send path. The Decisions projection must still confirm the sender is in scope before the card offers Answer; an unconfirmed scope keeps the detail read-only.

When cancel is refused because the answer was already accepted (#710),
keep the existing refusal placement and explain that the answer stays and
a correction is a new message. Do not offer another control.

An open local question's card uses the conversation's Markdown body. Keep the list's excerpt until the exact saved message arrives. A body read failure and Retry belong to the text region; they do not disable Answer or remove its draft. Keep the body in the card's normal page flow, including when the existing Show the full message action is present.

A typed choice field shows pictures from the question's own body (#743): an image whose alt text equals a choice's title exactly moves to that choice, only when every choice of the field has exactly one such image; otherwise every image stays in the body. The images that move leave the body. Both come from the one saved body read, so the card never shows a picture twice. A read-only card moves nothing. The Inbox and the Decisions detail open these pictures in the shared ImageViewer.

A question's App sample (#743) is the first top-level paragraph of the body that is one valid App link and nothing else; a link inside a sentence stays an ordinary link. The body's form alone decides it, so `QuestionSample` stands from the first frame that shows the saved body, never from the excerpt. Its name line is that link, starting at the text edge, its label ending with an ellipsis, with the act after it (Reopen for an ended page); the line has one height with and without the act. A question of another Studio shows the name as text and fetches nothing. The box has one size while the App opens, shows, fails or has ended, so the choices and Answer never move because of it. Only the caller's one embedded App host fills the box; a button inside the App never answers the question.

The typed form uses the shared field and option title helpers. The saved answer in Conversation uses those same titles, never a second QuestionCard (#725).
