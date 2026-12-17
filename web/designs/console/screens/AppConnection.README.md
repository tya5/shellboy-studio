# App connection chrome

`AppConnectionFooter` belongs in the App shell status slot. It uses the existing
Console StatusMark and navigation links for connection feedback. The managed Core
status link stays in the connected desktop footer; this is not conversation status
or a substitute for Core Settings.

At phone width the same App footer reserves one fixed-height touch line between
route content (below the Conversation composer) and bottom navigation. The line
shows only the existing connection mark and word in every connection state.
Its Button opens a portaled [Popover](../system/components/Popover/README.md)
with the existing guidance (or Live updates while connected) and the existing
connection setup link. The link stays available as the state changes while the
popover is open. A protocol refusal also retains the existing release notes link.
Press Escape or tap outside to dismiss. Never replace the line with an in-flow
notice, grow it to fit the message, or open the popover in response to a connection
change. This does not change the desktop footer or startup/Rescue placement.

`AppStartupChrome` occupies the existing startup or quit end-state App surface. It
keeps the App brand header and delegates progress and troubleshooting to the
existing PageHeader, status and action patterns in StartupProgress and
StartupTroubleshooting. Do not use it as a dialog or an overlay on the normal
shell. AppRescuePlacement still owns startup/Rescue/normal placement.

`app-connection-state` projects accepted Session and launcher publications plus
the local connected-once state and the one Quit state (#528). The App binding owns
subscriptions, command execution and Quit: both Quit buttons (startup progress and
Settings › Core after its confirmation) call the binding's shared Quit through
`AppQuit`; neither keeps its own exit state. The bridge answers
`bridge.studio_exit` on that call. While the answer is pending both Quit buttons
are disabled. An unsent request or a refusal keeps the page, shows the existing
not-sent notice or the bridge's reason where Quit was pressed, and leaves Quit
available. A lost answer is unknown: the state clears and the page shows Link's
real connection state, never quit or refused. An accepted Quit is published before
Link stops, so nothing reconnects. The App then shows the startup end state in
`AppStartupChrome`: "Studio has quit", and as a second line the database line only
when a startup database stage was running at acceptance. No Core status,
"Connecting to Core" or footer follows a quit. No startup reads originate from the
chrome.
