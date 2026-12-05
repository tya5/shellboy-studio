# Studio #369: frame-free setting value affordance

This review-only mock mounts the production Console at `d2600bc9` with a
synthetic owner config. Before uses the unmodified product. After enables a
mock-only stylesheet for the two Settings chooser buttons. No product code,
control behavior, routes, pane layout, or config writing changes.

From `web/mocks/studio-369/`, run `npm exec -- vite --host 127.0.0.1 --port 4369 --strictPort`.
Open `http://127.0.0.1:4369/?section=index&variant=before` or use
`variant=after`; switch to the other screen with `section=general`. Add
`lang=ja` for Japanese. The screenshots are desktop Chromium at 1440 CSS px.
The preview retains the existing ghost Button hover/focus styling; the marker
is visible without hovering. This is design evidence, not approval or a
runtime change.
