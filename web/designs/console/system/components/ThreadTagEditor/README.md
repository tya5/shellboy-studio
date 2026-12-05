# ThreadTagEditor

Edits one Thread's tags from its existing sidebar row-menu action. It resolves the current row from the live owner-backed row signal, so accepted tag changes appear after owner hints without a separate source of truth. Uses the standard Section, Field, ButtonGroup and Notice patterns.

- **Place:** in the app alert/perimeter region opened by the sidebar row action; it stays aligned with page content.
- **Do not use for:** multi-Thread tag editing; that action was intentionally removed with the Threads organizer (#138).

The inline surface owns focus return when dismissed while focused. After the
commit it tries the visible invoking control, then the closed drawer's opener
or the collapsed rail's expand button, otherwise the visible list heading.
Callers supply the resolver and do not add a second return handler; already
moved focus is left alone.

Enter in the tag field does not add a tag while confirming an IME conversion.

Place the existing pending or no-change reason with the blocked tag action or Apply button, keeping it focusable. Do not use disabled reasons to display an owner refusal or to explain available tag choices.

The secondary Add to list action uses the shared Ghost Button (#299); Apply retains Primary.
