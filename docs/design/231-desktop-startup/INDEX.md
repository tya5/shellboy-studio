# Studio #231: Desktop startup troubleshooting

Design only. [Startup-path inventory](INVENTORY.md) traces Studio main `730fca29ff18bb9ed877c5d3cc544e5fbe05038a`; [standalone mock](mock.html?os=windows&case=locked) uses synthetic paths, status, PID, time and stage. No Core process was started, stopped or read. Core #512 facts and process-end are shown as a future state, not available features.

**Pattern:** [Studio EmptyState README: View](https://github.com/tya5/shellboy-studio/blob/730fca29ff18bb9ed877c5d3cc544e5fbe05038a/web/designs/console/system/components/EmptyState/README.md#L3-L12) supplies the shared perimeter, heading/body spacing and one primary action. This borrows the layout for an unavailable view, not the semantics of an empty result. Outside reference: [Apple ContentUnavailableView](https://developer.apple.com/documentation/swiftui/contentunavailableview) pairs the unavailable condition and explanation with a recovery action. PageHeader and Button styles and light tokens come from the same Studio tree.

**Surfaces:** If Studio HTTP is available, open the Studio tab even when Core is not ready. If Studio HTTP fails, open the self-contained local troubleshooting file with the same cause, available facts and a next step. The file captures were loaded as local files, not from the mock server. A broken OS browser handler can still prevent a tab; use an independent opener if available and show the saved file path only as a last resort. The mock demonstrates controls, not launcher integration. The default local-file mock has no handoff: it gives the manual recovery step directly and offers Copy details, without Retry. The [matched server failure with an authorized handoff](mock.html?os=windows&case=server&handoff=authorized) shows Retry instead; the query parameter selects mock data only, never grants authority. No automatic retry, timeout change or process termination.

**Actions:** Retry is primary only when Studio can act or a launcher handoff is authorized. Copy details is always available. Only the typed locked/nonresponding case offers End that process and start again. The [Button README danger rule](https://github.com/tya5/shellboy-studio/blob/730fca29ff18bb9ed877c5d3cc544e5fbe05038a/web/designs/console/system/components/Button/README.md#L15) calls for the `stop` border and text on the trigger; the [filled `stop-confirm` rule](https://github.com/tya5/shellboy-studio/blob/730fca29ff18bb9ed877c5d3cc544e5fbe05038a/web/designs/console/system/components/Button/README.md#L28-L29) applies only to the final action. The confirmation names PID and start time, focuses Cancel and returns focus to its opener on dismissal. A future implementation must recheck the same process identity and lock before doing anything. When Core is already usable, the setup-warning Retry does not restart it.

## Light desktop pairs

1440 × 900 original browser pixels, DPR 1, synthetic Windows/macOS path variants rendered by the same isolated Chrome on macOS. These are not native Windows/macOS captures or proof of OS behavior, real Core behavior, assistive technology, or clipboard permissions. Images link to originals. [Hashes](SHA256SUMS) and [capture script](capture.mjs) are included.

| Cause | Windows | macOS |
| --- | --- | --- |
| Core still starting | [![Windows starting](shots/starting-windows.png)](shots/starting-windows.png) | [![macOS starting](shots/starting-macos.png)](shots/starting-macos.png) |
| Core exited before ready | [![Windows exited](shots/exited-windows.png)](shots/exited-windows.png) | [![macOS exited](shots/exited-macos.png)](shots/exited-macos.png) |
| Core data directory locked (future #512 evidence) | [![Windows locked](shots/locked-windows.png)](shots/locked-windows.png) | [![macOS locked](shots/locked-macos.png)](shots/locked-macos.png) |
| Confirm end/restart (future #512 evidence) | [![Windows confirmation](shots/confirmation-windows.png)](shots/confirmation-windows.png) | [![macOS confirmation](shots/confirmation-macos.png)](shots/confirmation-macos.png) |
| Startup settings unavailable | [![Windows settings](shots/settings-windows.png)](shots/settings-windows.png) | [![macOS settings](shots/settings-macos.png)](shots/settings-macos.png) |
| Studio settings or log folder unusable | [![Windows storage](shots/storage-windows.png)](shots/storage-windows.png) | [![macOS storage](shots/storage-macos.png)](shots/storage-macos.png) |
| Bundled Core missing | [![Windows missing](shots/missing-windows.png)](shots/missing-windows.png) | [![macOS missing](shots/missing-macos.png)](shots/missing-macos.png) |
| Loopback bind failed | [![Windows port](shots/port-windows.png)](shots/port-windows.png) | [![macOS port](shots/port-macos.png)](shots/port-macos.png) |
| Studio server failed (manual recovery, no handoff) | [![Windows server](shots/server-windows.png)](shots/server-windows.png) | [![macOS server](shots/server-macos.png)](shots/server-macos.png) |
| Studio server failed (authorized Retry handoff) | [![Windows authorized handoff](shots/server-handoff-windows.png)](shots/server-handoff-windows.png) | [![macOS authorized handoff](shots/server-handoff-macos.png)](shots/server-handoff-macos.png) |
| Studio identity/health verification failed | [![Windows verify](shots/verify-windows.png)](shots/verify-windows.png) | [![macOS verify](shots/verify-macos.png)](shots/verify-macos.png) |
| Another data directory | [![Windows  directory](shots/directory-windows.png)](shots/directory-windows.png) | [![macOS  directory](shots/directory-macos.png)](shots/directory-macos.png) |
| Existing Core refused connection | [![Windows attach](shots/attach-windows.png)](shots/attach-windows.png) | [![macOS attach](shots/attach-macos.png)](shots/attach-macos.png) |
| Core configuration initialization failed | [![Windows config](shots/config-windows.png)](shots/config-windows.png) | [![macOS config](shots/config-macos.png)](shots/config-macos.png) |
| Core could not start | [![Windows spawn](shots/spawn-windows.png)](shots/spawn-windows.png) | [![macOS spawn](shots/spawn-macos.png)](shots/spawn-macos.png) |
| Setup warning; Studio remains usable | [![Windows warning](shots/warning-windows.png)](shots/warning-windows.png) | [![macOS warning](shots/warning-macos.png)](shots/warning-macos.png) |
| Default browser failed to open Studio | [![Windows browser](shots/browser-windows.png)](shots/browser-windows.png) | [![macOS browser](shots/browser-macos.png)](shots/browser-macos.png) |
