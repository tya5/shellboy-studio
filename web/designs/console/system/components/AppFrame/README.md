# AppFrame

- **Use for:** Host an open app in a sandboxed iframe without `allow-same-origin`; keep it mounted but hidden when inactive.
- **Do not use for:** Use AppCard for library entries and native Studio views for Studio-owned content.
- **Why:** An opaque origin isolates the app from Studio's cookie, storage and DOM without requiring a second port. The app opts into Studio CSS itself.
- **Source:** [Studio Apps design](../../../../../../docs/design/apps.md)

Hosts an app's page in a sandboxed iframe without `allow-same-origin`, so the page has an opaque origin: it can't reach the Web UI's cookie, storage or DOM, even on the same port. It is hidden, never removed, while another tab shows. The console's open Apps keep their frames in `AppFrames`, one layer under the shell, and are never moved to another parent or reordered: a moved frame loads its page again. The page is the app author's: nothing from the design system reaches inside unless the app loads `/_shellboy/ui.css`.

`id` names the frame, so the tab panel it belongs to can own it (`aria-owns`) although the frame is drawn in the
`AppFrames` layer. `style` places the frame over its pane's slot. The slot hands the layer its box and its two edges:
focus leaving the frame by Tab goes to an edge, and the browser goes on from there. Entering is taken from the window's
`blur` with the frame active, by Tab or by a click; going back into an App starts at its beginning.

Styles are colocated in `system/components/AppFrame/style.css`.

Styles: style.css in this directory

Layout Apps (#439) use this same frame inside CompactApp, after the bridge
qualifies the launch against the installed App, exact owner and Thread. Never
pass a URL or a sandbox override from a layout document.
