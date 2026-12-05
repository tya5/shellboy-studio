# App connection chrome

`AppConnectionFooter` belongs in the App shell status slot. It uses the existing
Console StatusMark and navigation links for connection feedback. The managed Core
status link stays in the connected desktop footer; this is not conversation status
or a substitute for Core Settings.

`AppStartupChrome` occupies the existing startup or detached App surface. It
keeps the App brand header and delegates progress and troubleshooting to the
existing PageHeader, status and action patterns in StartupProgress and
StartupTroubleshooting. Do not use it as a dialog or an overlay on the normal
shell. AppRescuePlacement still owns startup/Rescue/normal placement.

`app-connection-state` projects accepted Session and launcher publications plus
the local connected-once and Exit state. The App binding owns subscriptions and
command execution; an unsent Exit stays attached, and a sent Exit schedules
detach before stopping Link. No startup reads originate from the chrome.
