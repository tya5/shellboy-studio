# Studio #298a Picker fixture

The fixture mounts the production Console and its real Thread settings, Picker, WorkSheet,
DataTable and ListRow. It supplies a synthetic directory listing only. It never reads real
paths, saves settings, or rewrites product source. Use `?after` for local browsing,
`?after&remote` for the editable remote field, and `?lang=ja` for Japanese.

From `web/`, run `npm exec -- vite --config mocks/studio-298/vite.config.mjs --host 127.0.0.1 --port 4398 --strictPort`.
With the mock server running, set `MOCK_URL` and `CHROME_BIN`, then run
`node mocks/studio-298/capture.mjs OUTPUT_DIRECTORY`. The shared Chrome pipe launches a disposable profile and owns the exact page. The script checks visible row order
in both sort directions and track alignment in EN/JA at 1440/390 px. It is synthetic evidence,
not installed-application or physical-device evidence.

The broader, approved mock-v2 placements and capture matrix remain available at `2f0a48b4e` and
under `evidence/studio-298`. This fixture covers the narrowed #298a production placement only.
`?screen=parent` and `?screen=model` open explicit synthetic adapters using the same shell.
Guide registration, registered Places, attachments and Markdown preview are separate work.
