# Typed Section

Use `Section` for one named subject. Supply exactly one homogeneous family of List, Property, or Metric descriptors, or one closed embedded view. Compose related subjects as peers; never put one Section inside another. Use an ordinary page layout or a dialog for content outside this contract.

List rows carry a leading mark, a title, typed secondary facts, one optional switch or icon action, and one optional menu. Only rows with a menu reserve its in-flow hit area; menu visibility does not affect that row's layout. Keep shared value and control columns unchanged. The renderer formats paths, time, elapsed duration and counts. Use `work.backgroundPlacement` for an accepted placement fact, not for the action that moves a shell to the background. Property labels wrap only at phrase boundaries; metric values align to the end. Preserve raw facts until rendering rather than joining display strings in screens.

Publish counts from accepted owner evidence and share that projection with the tab badge. An absent count is unknown, not zero. An exact zero needs a complete empty cut. The cap action opens known hidden rows; a cursor authorizes paging, not an invented count. The data pager retains request admission, pending state and retry. Section renders the caption action and owns focus across list drill-in and Back.

- Use List for repeated named entities that may open a destination. Do not use it for label/value facts or move text buttons into the row control lane.
- Use Property for labeled configuration or detail facts, including a closed value editor when needed. Do not place narrative content, free-form forms, or a second Section in its value cell.
- Use Metric for numeric observations that need consistent units, alignment, precision, or coverage formatting. Do not use it to lay out controls.
- Use an embedded view for one chart, data table, log, editor, admitted app frame, or pairing panel. It is the whole body, not a row or a wrapper for arbitrary content.
- Keep workflows such as Setup and Share outside Sections. A workflow can publish a peer Section for a standalone result, such as the Share preview of accepted before/after facts.

The `execution` List mark uses the History execution line with typed command, elapsed/duration, and placement facts. Publish only accepted timing; omit unknown timing or placement. The row target and menu remain at the Section boundary.

Section state uses one vocabulary independent of the drill-in ID. Use `sign-in-needed` or `unavailable` only for access facts, `partial` for a readable cut that cannot yet classify the rows or prove emptiness, `failed` for a read that did not produce a value, and `stale` for retained facts after a failed refresh. Leave diagnostics at their read owner. Keep facts beside, not inside, a chart or QR view.

Use Property rows for a named full value or editor: the label and value share a line only when both fit. Use the closed Analytics table for Analytics summaries, model actions and ranking; use the separate resource index table for index facts. Neither accepts renderer callbacks or screen-supplied markup. Execution List marks carry their own secondary content and cannot also publish ordinary value or line-two slots. ListRow gives the execution line the trigger width beside any disclosure cue, rather than using the ordinary icon/title/value tracks.

Use the compact icon heading action for one owner-scoped control in a narrow section, following [shadcn/ui SidebarGroupAction](https://ui.shadcn.com/docs/components/sidebar). The trailing action reserves its own column and only the title ellipsizes. Give the action an accessible name; publish availability through the typed `state` slot, never by appending a separator and status to the title. Use the existing `scope` line-two fact for single-line owner metadata, not for controls.
Heading counts always use a reserved `CountValue` lane. In typed list rows, the trailing value/chevron column and line-two right value use stable widths. Do not join a changing count to a title. In request and other typed list rows, use `line2.right: clock-time` for the localized wall clock. It keeps its full width; the title and secondary party label may truncate. The clock stays on the existing secondary line, before the separate menu.

Use `valuePlacement: "secondary"` when a list row owns a secondary status slot. In narrow lists align status beside the secondary fact, not on an unrelated third line. When there is both a command and a timestamp, place the command first and align the timestamp with status below it. Let the timestamp wrap rather than clip. An absent timestamp does not take a slot. Preserve the full status caption as a tooltip, and keep shared value and control columns unchanged.

Storage line-two totals and both continuation labels use the shared count renderer inside the existing translated phrase. Supply an `ExactCountFact` for a known continuation amount and use `"unknown"` for a cursor-only continuation. For a capped list, Section still derives the hidden amount from known rows and any exact total, never from a lower bound.

Use the `storageTotal` list-row anatomy for a storage count and byte size, or unavailable text. It replaces `line2` and cannot carry a separate title value or value placement. The anatomy selects the full title lane even when totals are unavailable. Let the title fill the row up to its control; on the secondary line, use a compact fixed byte-size slot alongside localized item-count or unavailable text. The size slot stays reserved when bytes are unknown.

The standalone effort property uses the shared ModelPicker effort control: it keeps the chip group intact and displays a blocked reason once above it, not under individual chips.

For explicitly enrolled settings and Instructions heading actions, the Section owner supplies one reason; only the marked row editors, Undo actions, or text heading action reference it. RemoteThreadList supplies its own Notice ID to its continuation and keeps the Reading live region visually hidden during paging. Other Sections and row actions do not opt in by ancestry.

Work pending-input rows (#512) publish `pendingInput.holder` as an accepted shell or Run fact, not as line-two party metadata. Section puts the holder below the title, before ordinary secondary facts, and uses a compact disclosure lane rather than the fixed status-value column. A shell may supply its accepted label; a Run uses its row's label when present, otherwise the existing localized Run label. Do not infer a holder from another running row. Other Work rows keep their existing anatomy.
