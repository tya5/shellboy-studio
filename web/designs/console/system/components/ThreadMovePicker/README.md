# ThreadMovePicker

Set parent in the conversation header or sidebar row menu opens the shared #298 Picker (APG Modal Dialog). The candidates are the picker's own paged `thread.list`, read while it is open: any live Thread, the filter sent to Core as `query`, archived Threads left out (#587). Shown rows stay until the next filter's result replaces them; a further page is the shared `list-action` Button at the end, and a failed read shows a Notice with Retry in its place. Select a row, then Choose to advance in the same modal; only Move sends a mutation. The results viewport is full-screen on phones; the follow-up sizes to its content. Keep pending, refusal, and accepted feedback in the modal.

WorkSheet owns dismissal and focus return. Do not use for bulk reparenting, inline editing, or immediate commands.

Use `PickerOption` for candidate selection; do not use panel navigation targets or move the Choose action into the row.
