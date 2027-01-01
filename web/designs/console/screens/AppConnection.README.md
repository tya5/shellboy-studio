# App connection chrome

`AppConnectionFooter` belongs in the App shell status slot. It uses the existing
Console StatusMark and navigation links for connection feedback. The managed Core
status link stays in the connected desktop footer; this is not conversation status
or a substitute for Core Settings.

While the view holds the token prompt or the sign-in view, the view says what to
do: the footer shows only the mark and "Not connected", without guidance or the
setup link, at every width (#762). At phone width the word is then plain text,
unless a band fact leaves something to open.

## Band slot (#552)

The desktop footer reserves one typed slot between the connection text and the
right side (Live updates and the right ShellToggle). It is always mounted, one
line high, and changes in place: a fact arriving or leaving never mounts or
unmounts footer layout or anything above the column. It shows one fact at a time,
chosen by the single priority function `bandNotice` in `app-connection-state`:

1. an action error: `AppModel.bandFeedback`, the one owner for every action
   (Thread menu, header, Stop, Interrupt, Retry, Archive, New, shell actions)
   except a Thread delete: its failure after the sheet closed stands at the
   foot of the Thread list (`AppModel.threadDelete`, Studio 653/685), never here. A Work panel sheet failure reaches the band if the sheet has closed, unless it was dismissed. An action that reports here clears the line when it starts;
   the newest arriving failure replaces it. Success, previews, and actions with
   their own error surface do not change it. Dismissal and navigation clear the
   line; a directory move or page reload also retires old results. A reconnect
   or new Core instance with the same owner key does not clear the line.
2. the launcher setup warning (while connected),
3. the desktop diagnostic,
4. a newer release the person has not dismissed.

Each fact is one short, ellipsized line with its full text in a Tooltip. A
release adds the release link and Dismiss (this version); an error adds Dismiss.
A setup warning or diagnostic adds **Startup details**, which opens the existing
SetupWarning Section (with Copy details) in a WorkSheet; the band never grows to
hold it. The sheet is the person's: it keeps the details it was opened with
until the person closes it, even if the band fact changes underneath, and it
never reopens on its own. The App binding (`appBandNotice` in App.tsx) supplies the facts and the
dismiss/details bindings; the footer owns only layout and the sheet's open state.

At phone width the slot shows the short text only, at the end of the band. The
whole band is one target (Studio 635): a tap on the mark or on the cut text opens
the status popover (`status-phone-details`), which holds the full text and the
slot's actions (release link, Dismiss, Startup details). An error's line there
has the same failure tone as in the band. The slot stays outside the Button, so
its alert or status is announced and the Button is named by the connection word
only; the Button's hit area stretches over the band.

At phone width the same App footer reserves one fixed-height touch line between
route content (below the Conversation composer) and bottom navigation. The line
shows the existing connection mark and word in every connection state, and the
band slot's short text.
Its Button opens a portaled [Popover](../system/components/Popover/README.md)
with the existing guidance (or Live updates while connected) and the existing
connection setup link. The link stays available as the state changes while the
popover is open, until the view asks for the token or the sign-in. A protocol refusal also retains the existing release notes link.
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
Settings › Studio, Startup and quit, after its confirmation) call the binding's shared Quit through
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
