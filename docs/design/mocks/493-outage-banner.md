# Studio #493 - managed Core outage banner

Design comparison only. Neither option is approved or implemented.

## What the banner adds

| Fact or action | Core banner | Disconnected footer |
| --- | --- | --- |
| Studio cannot reach the owner | Implied by the lifecycle notice | Explicit Disconnected status |
| Managed Core lifecycle | Starting, stopping, stopped, or failed | No managed lifecycle fact in the disconnected footer |
| Last reported startup stage, when present | Shown during startup; e.g. Last reported stage (endpoint). Not a progress prediction. | Not shown while disconnected |
| Recovery destination | Open Core settings: managed launcher and diagnostics | Open connection setup: connection configuration. Not the same destination. |

The connected managed footer already links to Core settings. The App startup
and detached experiences have their own progress/troubleshooting surface.
Neither option changes those surfaces, other Notices, reads, or Core controls.

The Notice banner is deliberately in flow. Its height is the cause of the
Conversation jump; neither reserving an empty row nor overlaying History is
proposed. The existing App connection status slot is the candidate alternative.

## Options

- **A - remove the outage banner from the mounted shell.** Leave the existing
  Disconnected footer, guidance, and Open connection setup action alone. The
  mounted shell loses the visible lifecycle/stage and direct Core settings
  shortcut while disconnected. Core settings remains the diagnostics surface.
- **B - use the existing status slot.** Keep Disconnected and Open connection
  setup, with the lifecycle/stage and direct Open Core settings link alongside
  them. No additional row: prioritize the status and actionable links over
  the stage. At narrow widths and in longer locales, prevent growth without
  dropping keyboard access or creating a second status surface; that treatment
  must be decided and checked if B is chosen.

**Recommendation: A**, unless the direct managed Core shortcut during an outage
is required. Disconnected and connection setup already cover the common case;
B preserves a useful operator shortcut and diagnostic fact at the cost of a
busier status bar and a narrow-width design decision.

## Real-screen comparison

The comparison uses the accepted-for-landing #489 Studio binary
`bccc207582e57937f579279bee0633d0916bb969`, exact Core IPC 118, a disposable
owner and a local mock provider. A and B are temporary browser-only edits on
the same disconnected screen, not product code or full device qualification.
Captures remain outside Git under `.local/claude/looks/493-mock/`.

At 1440 x 873, the current outage put the bottom of the Conversation alert
slot at y=90 px; both mocks put it at y=64 px. The footer measured 35 px in
all three outage variants. The Thread header stayed at y=0 px: it is History
below the alerts, not the header, that moves. The desktop result does not
establish that B fits narrow widths or longer localized strings.

| Capture | Screen |
| --- | --- |
| `01-before.png` | Connected reference |
| `02-current-outage.png` | Current outage with the in-flow banner |
| `03-option-a-remove.png` | Same outage, banner hidden |
| `04-option-b-status-slot.png` | Same outage, detail and Core action in footer |
| `05-immediate-reconnect.png` | Unmodified Studio at owner return |
| `06-reconnected.png` | Unmodified Studio after the replacement History cut |
