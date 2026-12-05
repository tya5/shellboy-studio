# Configured instruction file preview (#319)

In Thread Settings, the saved project instruction path opens a read-only sheet.
This reuses the shared Button, WorkSheet and Markdown renderer. Change still
edits the setting through the original flow. Unset paths do not open a sheet.

One authenticated Studio action reads one exact `agents` declaration on the
selected Core instance. The path is an expectation, not file authority. No
read is issued on mount. Saved global or launch layer reads are not exposed by
Studio's preview route. No Apps API or rescue access is added.

The preview transition retains only the accepted response pages for the open
sheet, bounded by Core's loader contract. It validates byte offsets, total
length and hash continuity, and publishes only the full body. The shell issues
each requested page through the selected Core and owns cancellation. If Core refuses a page,
Studio discards the partial result and displays Core's message verbatim.
Reopening starts a new exact read. Closing, replacing the shown declaration,
or changing owner discards the sheet's data and cancels its active read.
Studio does not add a size cap or infer truncation.
