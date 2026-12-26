# ThreadTagEditor

Edits one Thread's tags from its existing sidebar row-menu action. It resolves the current row from the live owner-backed row signal, so accepted tag changes appear after owner hints without a separate source of truth. Uses Field, ButtonGroup and Notice inside the shared WorkSheet (APG Modal Dialog).

- **Place:** open the modal from the header or sidebar row menu; never place the editor in the alert strip.
- **Do not use for:** multi-Thread tagging. WorkSheet owns focus return to the live opener or layout fallback.

Enter in the tag field does not add a tag while confirming an IME conversion.

The sheet names the Thread first (its name and short ID), keeps the tag entry and the add/remove toggles in the body, and puts Apply in the footer after Cancel (#660). Apply's no-change reason stands at the start of the footer; an owner refusal is the sheet's outcome above the footer. Do not use disabled reasons to display an owner refusal or to explain available tag choices.
