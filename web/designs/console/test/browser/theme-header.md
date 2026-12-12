# Theme header geometry witness

Run manually against a disposable, loopback-only Studio/Core pair with English
UI and a fresh Chrome profile. Put the following in the fixture owner's
`studio/themes/header-fit.json` under its data directory:

```json
{"version":1,"tokens":{"size-touch":55,"space-12":15,"size-shell-column":55,"size-shell-rail":56}}
```

Run `node web/designs/console/test/browser/theme-header.mjs CHROME PROFILE URL`,
using that test pair's loopback URL (the script expects the fixture bridge to
have authentication off, not a shared or remotely reachable instance). It
opens Appearance, checks the original 48px desktop and phone headers, then
selects the file through Appearance, which validates and applies it. It measures the
actual header Settings button on the phone and the aligned desktop headers.
No style or token is injected into the page. This witness is not part of CI.
