# ThreadTagEditor

Edits one Thread's tags from its existing sidebar row-menu action. It resolves the current row from the live owner-backed row signal, so accepted tag changes appear after owner hints without a separate source of truth. Uses Field, ButtonGroup and Notice inside the shared WorkSheet (APG Modal Dialog).

- **Place:** open the modal from the header or sidebar row menu; never place the editor in the alert strip.
- **Do not use for:** multi-Thread tagging. WorkSheet owns focus return to the live opener or layout fallback.

Enter in the tag field does not add a tag while confirming an IME conversion.

Place the existing pending or no-change reason with the blocked tag action or Apply button, keeping it focusable. Do not use disabled reasons to display an owner refusal or to explain available tag choices.
