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

`AppStartupChrome` occupies the existing startup or detached App surface. It
keeps the App brand header and delegates progress and troubleshooting to the
existing PageHeader, status and action patterns in StartupProgress and
StartupTroubleshooting. Do not use it as a dialog or an overlay on the normal
shell. AppRescuePlacement still owns startup/Rescue/normal placement.

`app-connection-state` projects accepted Session and launcher publications plus
the local connected-once and Exit state. The App binding owns subscriptions and
command execution; an unsent Exit stays attached, and a sent Exit schedules
detach before stopping Link. No startup reads originate from the chrome.
