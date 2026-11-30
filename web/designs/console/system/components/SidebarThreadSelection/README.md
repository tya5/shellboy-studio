# SidebarThreadSelection

- **Use for:** Explicitly selecting sidebar Threads for exact-set delete and bulk archive/unarchive (#138). Place Select in the sidebar heading, SelectionBar after the filters, and each shared RowCheckbox before its Thread link. Preview deletion in ThreadDeleteDialog.
- **Do not use for:** Single-Thread actions, bulk tag editing, or pinned and unread counts. The sidebar keeps its own list, grouping and focus policy.
- **Behavior:** At phone width, active Thread selection hides sidebar destination navigation; closing selection restores it. Archive, Unarchive, Delete, and Close use the same ghost action form at every width. Archive and Unarchive each submit in one press; Archive is reversible. Delete still opens ThreadDeleteDialog for its preview. Owner receipts supply result counts; selection updates only after accepted owner results.
- **Why:** Selection belongs to Thread IDs, so pinned and ordinary rows agree. No filter or collapsed tree expands the explicit selection. Cancel never deletes anything.
- **Lifetime:** `useSidebarThreadSelection` returns `start` and `bar` as render factories. Call them at their render sites; do not store the resulting mounted VNodes on the selection result or in retained callbacks. Preact parent links on those VNodes can keep obsolete Conversation renders alive.
- **Sources:** [SelectionBar](../SelectionBar/README.md) and [ThreadDeleteDialog](../ThreadDeleteDialog/README.md) (WAI-ARIA Alert Dialog).

Open **Select Threads** from the Thread header’s overflow menu.

- **Mock comparison (#209):** the A/B/C browser-fixture variants use the same SelectionBar, Button, Icon, and Menu components inside the live App sidebar. This is capture-only scaffolding; remove the optional variant path and its styles when the chosen action bar is built. Do not use the mock variant in product UI.
- **Capture-only variant debt (#209):** `?view=sidebar-selection-mock&option=A|B|C` exercises the real App sidebar with fixed synthetic selection; remove the optional `mockVariant` prop, mock-only styles, and fixture query after the user chooses a bar.
