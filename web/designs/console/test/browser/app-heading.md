# App section-heading witness (#577)

Run manually from `web/` with a disposable Chrome profile. The script starts its own loopback Vite server on a fixture owner and mounts the
real Console with a synthetic App (`app-heading-app.html`, no real App) last in the left sidebar. The App heads its section with the
documented `.sb-group-label`, served through `/_shellboy/ui.css`, and its body is the one in the App guide's example.

```sh
node designs/console/test/browser/app-heading.mjs "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" /tmp/app-heading-profile /tmp/app-heading-out
```

In English and Japanese, in Console and Light, at 1280, it asserts that the App's heading computes the same font family, size, weight, line
height, colour, case, letter spacing and bottom margin as Studio's own Threads heading, that its left edge is Studio's, and that a first heading
takes no space above it. It writes a screenshot of each case to the output directory. No style is injected. This witness is not part of CI.
