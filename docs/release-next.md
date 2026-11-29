# Studio release notes draft

This draft describes changes already on Studio main. It is not a release candidate and does not specify a release pairing.

## Changes since v0.4.4

- **Analytics offers rolling 24-hour usage on Overview (#187).** Overview shows hourly requests across all Threads and can compare them with the previous 24 hours. Tokens, Compaction and Threads continue to use the selected N-day range; the 24 hours control is available only on Overview. Large token values use compact notation, and lower-bound counts round down so they do not overstate what is known.
- **Interrupted writes can be checked without creating a duplicate (#185).** If Studio cannot confirm whether a message or action reached Core, it retains the original attempt and offers **Check outcome** when a receipt can be checked; it does not silently retry under a new operation ID.
- **Saved Context commands are visible in Activity (#182).** The **Context commands** group appears after **Schedules**, including in the phone sheet. Open a row to read its saved command and timeout; this panel does not run or edit commands.
- **Studio guides are available through Core docs (#183).** Studio registers its bundled guides as the `studio` docs source during setup, so they can be found with `shellboy docs list` and read with `shellboy docs get`. If you remove the source, Studio does not add it back automatically.
- **Apps open as separate pages and can update from their Thread (#176).** Open an app from its Thread's **Possessions** or from the Apps catalogue. App pages can redraw when their Thread or one of its services changes files in the app's `data/` folder. Review an app before using it: its Thread may have started a service that runs as a program on the owner's machine. See [Apps, guides, and troubleshooting](guides/user-guide.md#apps-guides-and-troubleshooting).
- **Apps can call named services of their Thread (#177).** Use `shellboy.call("tracker", "/issues")` to call a named Core service registered to the app's owning Thread. Multiple app pages can use the same service, and a page can call more than one. The page cannot start a service itself. See [Apps, guides, and troubleshooting](guides/user-guide.md#apps-guides-and-troubleshooting).
- **Studio accounts for reusable data with one byte budget (#184).** **Retained data budget (MiB)** in Settings controls how much reusable history, shell output, app pages and other retained data each Studio tab keeps. Under pressure, Studio evicts the least-recently-used data not in use first. See [Studio retained data](guides/user-guide.md#studio-retained-data).
- **Activity and Apps listings report bounded results accurately (#186).** Activity shows sections in a fixed order and reports incomplete reads instead of claiming empty results. Apps names appear in the catalogue; its list refreshes after changes and avoids repeating pages when Core returns the same cursor.

## Upgrade

Requires Shellboy Core v0.18.0 (IPC 58).

Quit both Studio and Core before upgrading. Back up the entire Core data directory and any configuration files stored outside it before starting the new Core. Startup may migrate data; an automatic downgrade is not provided.
