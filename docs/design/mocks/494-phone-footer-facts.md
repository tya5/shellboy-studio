# Studio #494: Core connection on a phone

Design comparison only. No option is approved or implemented. The
[#493 decision](https://github.com/tya5/shellboy-studio/issues/493#issuecomment-7715736144)
removes the managed outage banner at all widths and leaves the desktop footer
unchanged. #494 asks where the footer's existing Core connection state and
**Open connection setup** link go on the mounted phone shell.

## Research

| Product | What the public source shows | What Studio should take from it |
| --- | --- | --- |
| Happy, iOS agent client | [Home connection policy](https://github.com/slopus/happy/blob/55816208b6502c74e9024077b56e31cec66814f8/packages/happy-ios/Sources/HappyCore/Home/HomeConnectionStatus.swift#L3-L17) puts non-healthy socket status in the home header's subtitle slot, hides it when connected, and lets a custom subtitle win. | Put owner state in app chrome, not in a conversation row. Do not copy the conditional subtitle. |
| Orca, mobile agent client | [Session connection component](https://github.com/stablyai/orca/blob/2835b405853114c8e6e1772472aedb7f73ea0b6f/mobile/src/session/MobileSessionConnectionBanner.tsx#L9-L51) notes that ordinary reconnecting is already inline in the header; it conditionally overlays a notice below the header for some escalated or stalled states, with Retry in eligible cases. Its overlay avoids refitting content. | Keep the conversation viewport independent. Reject the auto-appearing overlay, extra states and Retry. |
| NextChat, responsive AI chat | Its [mobile-aware chat view](https://github.com/ChatGPTNextWeb/NextChat/blob/1d3dc331512929a4b1d3e82354e72acce33b5c7a/app/components/chat.tsx#L1681-L1701) shares [per-message Retry](https://github.com/ChatGPTNextWeb/NextChat/blob/1d3dc331512929a4b1d3e82354e72acce33b5c7a/app/components/chat.tsx#L1874-L1895). The [OpenAI client error path](https://github.com/ChatGPTNextWeb/NextChat/blob/1d3dc331512929a4b1d3e82354e72acce33b5c7a/app/client/platforms/openai.ts#L418-L431) passes failures to the [chat store](https://github.com/ChatGPTNextWeb/NextChat/blob/1d3dc331512929a4b1d3e82354e72acce33b5c7a/app/store/chat.ts#L498-L515), which puts the error in the response. | A failed send is not the same fact as the phone's connection to Core. Do not put owner state or setup in History. |
| ChatGPT | [OpenAI's error guide](https://help.openai.com/en/articles/7996703-troubleshooting-chatgpt-error-messages) documents network/WebSocket error messages but does not establish their placement in the iOS or Android UI. | Corroborates the distinction between connection errors and setup; not evidence for a mobile layout. |

These are source/documentation observations, not tests of competitors' installed apps.

## Options

| Option | Placement | Tradeoff |
| --- | --- | --- |
| **A. Inside More (recommended)** | Keep all three existing bottom controls. Tap **More** to show the existing status mark and word, followed by the actual **Open connection setup** link, above the existing links in the same anchored disclosure. | No new permanent control or loss of space for the other tabs. The state is one tap away rather than visible at a glance. |
| **B. Fixed status control beside More** | Reserve a fourth slot in the same bottom bar. Always show the status mark and word; tap it to reveal **Open connection setup** in an anchored disclosure. The fourth control is a disclosure button, not a route or an ARIA tab. | State is visible without a tap; all three existing controls get less horizontal room, especially at narrow widths and with larger text. |

In both, only the state word and mark change when the connection changes. The
control, panel if open, setup link and focus do not move or disappear just
because Core reconnects. The same setup address remains useful while connected:
the person can open the existing setup screen to inspect or change the
connection. Keeping the link available in the phone disclosure is a deliberate
design choice for approval; the desktop footer currently shows that link only
when disconnected. A disclosure opens or closes only through user interaction;
Escape returns focus and setup is a native link, following the existing
[MoreMenu](https://github.com/tya5/shellboy-studio/blob/61cb8f0ab0368919714a8ed8eaea71b8f3a43bdf/web/designs/console/system/components/MoreMenu/README.md)
and [APG disclosure navigation](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/).
Retain the existing App connection projection and feedback mark, as distinguished
from Thread/Run state in the [AppConnection footer contract](https://github.com/tya5/shellboy-studio/blob/61cb8f0ab0368919714a8ed8eaea71b8f3a43bdf/web/designs/console/screens/AppConnection.README.md)
and [StatusMark](https://github.com/tya5/shellboy-studio/blob/61cb8f0ab0368919714a8ed8eaea71b8f3a43bdf/web/designs/console/system/components/StatusMark/README.md).
Use the system's 44 CSS px touch minimum and keep focus visible without relying on color alone.

Neither option adds a row in the conversation, new copy, a toast, a lifecycle
stage, a Core settings shortcut, a network probe, a dependency or a new state.
Desktop, startup, Rescue, protocol refusal/release-notes access and unrelated
notices are outside this comparison and must not be regressed. The mocks cover
only Connected and Disconnected in a mounted Conversation, not refusal,
management controls, enrollment, text zoom or all locales. No implementation
until the placement and stable link policy are approved.

## Phone-width captures

Captures are local only under `.local/claude/looks/494-mock/`. Chrome emulation
is not physical-device testing. The History is synthetic and comes from a
loopback mock provider and a fresh disposable Core owner; the live owner and
its data were not used. Options are browser-only edits, not product code. The run used the available
pre-#493 Studio #492 witness binary (worktree tip `fe381882b`) and the pinned
Core `17542595` (IPC 118). The footer, phone tab bar and More components are
unchanged from the base `61cb8f0ab`. This is not a qualification of that
witness branch or of History recovery.

| File | Screen |
| --- | --- |
| `01-before-connected.png` | Unmodified phone, connected |
| `02-before-disconnected.png` | Unmodified phone, genuine disposable-owner outage |
| `02b-before-after-493-model.png` | Comparison baseline: hide the #493 banner and the phone attention footer, before adding either placement |
| `03-a-more-closed.png`, `04-a-more-open.png` | A: More closed and explicitly opened |
| `05-b-status-closed.png`, `06-b-status-open.png` | B: fixed state control and explicitly opened disclosure |
| `07-b-status-320-open.png` | B at 320 CSS px |
| `08-b-reconnected-open.png`, `09-a-reconnected-open.png` | B disclosure at reconnect; A opened after reconnect |
| `10-connection-setup.png` | Existing setup route reached through mock link |

The normal desktop footer is hidden on phones, but the pre-change CSS exempts
`.status-attention`. The unmodified outage can therefore show both the managed
banner above the conversation and a wrapping disconnected footer below it.
Removing only #493's managed banner does not remove the latter exception.
The normalized comparison hides that phone-only outage footer as well, since
A and B replace its presentation, not duplicate it. No change is proposed to
the desktop footer.

At 390 x 844 CSS px, the unmodified outage footer occupied 120 px and
Conversation began at y=116. The normalized baseline and both mock placements
put Conversation at y=64 with a 723 px height and the bottom bar at y=787;
opening either disclosure left those rectangles and the composer unchanged.
Both setup links were 44 px high; B's trigger measured 80 x 56 px at 320 px
wide. B's open panel and setup link stayed at the same coordinates on
reconnect, and the mock link opened `#/setup`. The witness had no mounted
History scroll box during the outage, and displayed the saved exchange again
on reconnect. These measurements isolate the placement from that separate
recovery behavior; they do not demonstrate no end-to-end History movement.
Raw measurements are in the local `comparison.json`.
