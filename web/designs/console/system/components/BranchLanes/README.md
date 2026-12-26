# BranchLanes

- **Use for:** Show a Thread family as vertical commit-graph lanes (top is oldest): where each line of work splits off, its messages, and its latest message, with actions on a selected message opening under it.
- **Do not use for:** A single message's branch link inside a conversation (use BranchMark), or dozens of short exploratory branches, where lanes get wide (fold them first).
- **Why:** Git GUIs (GitKraken, VS Code Git Graph, Sourcetree) show branches as coloured lanes with the name on the latest commit; acting on a selected row keeps fork and rewind next to the history they depend on. Research and sources: `docs/design/branches-redesign-research.md`; contract: `docs/design/branches-threads.md`.
- **Source:** [Studio Branches design](../../../../../../docs/design/branches-threads.md#branches-what-is-real)

Each lane has a colour slot from the three chart tokens (`chart-1` to `chart-3`) and is always written next to its name (`LaneName`), so colour never carries meaning alone; a fourth lane repeats a colour and keeps its name. Splits are diamonds, a lane's latest message is a ringed point, and a run of hidden messages is a dashed stretch with its count. Every split draws one curved connector per leaving lane from the parent's diamond to the child's column, to the right or, when the child reuses a column freed by an ended lane, to the left; the child's line then runs straight down from there.

**No layout jumps.** Lane width is one `size-lane-column` per open lane (`size-lane-column` at all widths), and each row kind has a fixed height: a message point is `size-control` + `space-8` on a wide frame and `size-touch` (44 px) on a phone, the name line above a tip and the split line below a split are `size-row-action`, and a collapsed run reserves the same `size-touch` slot at every width, whether opening it is available or not. Text is one line with an ellipsis. Only the selected row grows, by its actions. Rows are keyed by Core IDs, so a re-read with the same facts keeps every row element, its focus and the scroll position.

Rows are buttons: a click or tap selects a message and opens its actions under it (never hover). A run with an open action uses the shared borderless `Button` list-action variant; a passive run is text in the same slot. BranchLanes owns the slot, and Button owns the action styling and touch target. `onVisible` reports rows entering and leaving the viewport through one IntersectionObserver, so the screen reads text only for rows on screen; without an observer every row counts as seen.

Styles are colocated in `system/components/BranchLanes/style.css`.

Styles: style.css in this directory

Geometry uses the system `size-lane-column`, `size-lane-node`, and `size-lane-line` tokens; spacing tokens are reserved for gaps and insets. Graph positions keep their ordinal; only readable message kinds supply excerpts. Other kinds show a muted kind label: Tool output for `tool_result`, Record otherwise. Compare is a separate use of the shared Conversation list, without an ordinal gutter.

A collapsed range keeps Show visible but disabled when the graph is renewing the same path. Only a range with an admitted expansion shows its loading state.

Put the reason with the selected lane action when its existing admission decision blocks opening. Keep that action focusable and do not give unavailable reasons to the lane history itself.
