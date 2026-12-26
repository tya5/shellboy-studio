# BranchMark

- **Use for:** Link from a conversation row to an owner-reported divergence; put a point with no visible node on the preceding row.
- **Do not use for:** Use BranchLanes to show the whole family; don't infer a divergence from local row order.
- **Why:** The inline mark keeps the branch's actual context; the quiet branch/rewind link stays visible on phones.
- **Source:** [Studio Branches design](../../../../../../docs/design/branches-threads.md#branches-what-is-real)

Sits on a conversation row where one or more branches leave the path, and links to that point in Branches. Show it only when the page-scoped `thread.branches` read reports a point for the accepted History cut, using the owner’s exact count for either a fork or direct children; never infer it or read a whole family from Conversation. A row may represent rowless anchors that follow it. The viewport read sends one inclusive ordinal range and the accepted History revision. Work headings and other rows that do not draw a mark are not paint owners. Sum the owner-reported counts assigned to each paint owner and link to the last divergence by ordinal, not to the node of the row carrying the mark. A stale reply does not paint a mark.

Beside it stands the message's Branch or Rewind icon action (Message README): painted on hover or focus on a wide frame, always at phone width and on touch. Between two action boxes the mark keeps the boxes' glyph rhythm (`system/shared/message.css`).

Design system v2: it is a standalone navigation link (`accent`, no underline until hover or focus, `size-row-action` high and `size-touch` at phone width), not a bordered chip; bordered chips are only for tags and removable tokens.

Styles are colocated in `system/components/BranchMark/style.css`.

Styles: style.css in this directory

The branch link follows [Icon alignment](../Icon/README.md).
