# Sidebar overflow witness (#583)

Run manually from `web/` with a disposable Chrome profile. The script starts its own loopback Vite server on a fixture owner plus an enrolled
owner, so every left-sidebar part kind renders: a synthetic App (`sidebar-overflow-app.html`, no real App), `awaiting`, `thread-tools`,
`thread-list` with 30 rows, and `remote-thread-list`.

```sh
node designs/console/test/browser/sidebar-overflow.mjs "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" /tmp/sidebar-overflow-profile
```

For the App-first and App-trailing layouts in both themes, at 390 with the thread drawer open and classic (non-overlay) scrollbars, it asserts
that all five part kinds render, that the sidebar body scrolls vertically (so the scrollbar that narrows its content box is present), and that
no scroll container in the sidebar has `scrollWidth > clientWidth`. No style is injected. Before #583 it reports `DIV.side-middle` at
scrollWidth 305 against clientWidth 304; after, it prints `sidebar overflow witness: ok`. This witness is not part of CI.
