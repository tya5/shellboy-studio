# SidebarThreadSelection

- **Use for:** Explicitly selecting sidebar Threads for exact-set delete and bulk archive/unarchive (#138). Place Select in the sidebar heading, SelectionBar after the filters, and each shared RowCheckbox before its Thread link. Preview deletion in ThreadDeleteDialog.
- **Do not use for:** Single-Thread actions, bulk tag editing, or pinned and unread counts. The sidebar keeps its own list, grouping and focus policy.
- **Behavior:** At phone width, active Thread selection hides sidebar destination navigation; closing selection restores it. The full-width toolbar follows search and filters; icon-only Archive, Unarchive and Delete are ghost actions, Include descendants is in its overflow menu, and Close is text. Controls reach size-touch on phone. Archive and Unarchive each submit in one press; Archive is reversible. Delete still opens ThreadDeleteDialog for its preview. Owner receipts supply result counts; selection updates only after accepted owner results.
- **Why:** Selection belongs to Thread IDs, so pinned and ordinary rows agree. No filter or collapsed tree expands the explicit selection. Cancel never deletes anything.
- **Render lifetime:** `useSidebarThreadSelection` returns `start` and `bar` as render factories. Call them at their render sites; do not store the resulting mounted VNodes on the selection result or in retained callbacks. Preact parent links on those VNodes can keep obsolete Conversation renders alive.
- **Sources:** [SelectionBar](../SelectionBar/README.md) and [ThreadDeleteDialog](../ThreadDeleteDialog/README.md) (WAI-ARIA Alert Dialog).

Open **Select Threads** from the Thread header’s overflow menu.

Owner lifetime: the accepted-owner transition retires the shared Thread action controller before exposing the replacement. Submit through that controller; any follow-on operation must also be admitted by it. Retirement discards local intent and late receipts, not mutations already sent to Core. The Console remains mounted. If focus was inside the retired action surface, return it to its surviving opener or the Thread list.

At the selection limit show one in-flow caption after the SelectionBar, visible without hover or focus. All capped unchecked boxes reference it and remain focusable without toggling; checked boxes stay operable. Do not repeat the limit in every row or show it below the cap. Archive and Delete use the shared icon Button tooltip for their own blockers.

The descendants checkbox returns the Menu `keep` disposition so the item and its focus remain in place after toggling.
