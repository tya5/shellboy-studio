# ThreadTagEditor

Edits one Thread's tags from its existing sidebar row-menu action. It resolves the current row from the live owner-backed row signal, so accepted tag changes appear after owner hints without a separate source of truth. Uses the standard Section, Field, ButtonGroup and Notice patterns.

- **Place:** in the app alert/perimeter region opened by the sidebar row action; it stays aligned with page content.
- **Do not use for:** multi-Thread tag editing; that action was intentionally removed with the Threads organizer (#138).

Owner lifetime: the accepted-owner transition retires the shared Thread action controller before exposing the replacement. Submit through that controller; any follow-on operation must also be admitted by it. Retirement discards local intent and late receipts, not mutations already sent to Core. The Console remains mounted. If focus was inside the retired action surface, return it to its surviving opener or the Thread list.
