# Large Threads (#379)

The approved #379 list and detail frames use the Console PageHeader, action bands and SettingRow. The History row of Analytics > Storage opens the separate list. The action rows begin without a heading or empty band; Trim, archive, delete-set and export use the existing confirmation surfaces. Archive is omitted for archived Threads. Export never sends a delete or Trim; browser handoff does not imply a saved file.

The list requests Core pages of at most the existing Thread-list page size. Measure selected freezes the checked IDs; Measure all walks further pages as needed. No measurement starts on entry or on a tab change. There is only one outstanding measurement per review; Stop prevents a successor and lets the in-flight read settle, so a new start cannot overlap it. Closing or changing owner retires the review and discards stale results. Shared bytes are included in stored size; displayed sums are not reclaimable disk estimates.

The active list row shows Measuring by exact Thread ID, even if it already had a result from a previous pass. The per-Thread action copy describes what remains after Trim and makes clear that deletion is confirmed after export.
