# ContextRing

- **Use for:** Place beside Send/Stop to show measured input against the threshold and indicate owner-reported summary activity, or on an agent Thread the agent's own reported occupancy; open the Thread Analytics tab for measured usage and compaction.
- **Do not use for:** Use Meter for a resource budget elsewhere. Do not use this ring for time or summarization progress.
- **Why:** Measured fill and indeterminate summary activity answer different questions. Only the current owner flag activates the amber arc; missing values never produce a guessed fill.
- **Source:** [Studio #66: Orca and ChatGPT composer context indicators](https://github.com/tya5/shellboy-studio/issues/66); [Studio #79](https://github.com/tya5/shellboy-studio/issues/79); [Studio #80](https://github.com/tya5/shellboy-studio/issues/80)

Use beside the composer's send/stop controls once the Thread's connection kind is known. On an `http` connection it shows Core's measured input against Core's summary threshold (below). On an agent connection it shows the agent's own occupancy and never Core's threshold, because Core's summary does not run there and an agent's billed input is the sum of its requests, not the size of its context (#601, #626, section below). While the connection's kind is not known yet, the composer has no ring rather than one that later goes away. `contextFacts` is the one decider, from the connection kind of the last accepted config read, which a lost owner, a Core restart or a failed read does not clear; Thread settings offer the summary threshold, target and `summary_max_chars` only where `coreSummaryApplies`. The fill shows the measured input relative to the configured threshold, not time or summarization progress. The tooltip shows the measured input and Core's reported effective threshold using shared compact token units (for example, `41.2k / 200k`), followed by the state. The button's accessible name gives the exact amounts. A reported zero is `off`; missing values never produce a guessed number. The button opens the Thread Analytics tab (Orca/ChatGPT composer context indicator, Studio #66). Before the first measurement or when the threshold is missing, keep the same disclosure button with only its track and an unknown-state label; zero explicitly means disabled. When Core reports `thread.get.summarizing: true`, a same-size HTML wrapper rotates at the existing motion token (the circular track is symmetric), or the ring becomes stationary and dotted under reduced motion. It is indeterminate, not a progress estimate; use no new StatusMark.

The summarizing transform targets an inline-grid HTML wrapper rather than the SVG root (Studio #144; compositor-friendly transform pattern from the web.dev Animations guide). The wrapper retains the ring token dimensions; `will-change` is limited to the summarizing state and no-preference motion.

### Agent Thread (#626)

On a Thread whose connection is an agent, the ring shows the agent's own occupancy, `thread.get.agent_context` (Core #745): `used` of `size`, in tokens, as the agent reported them at the end of its last Turn ([Zed](https://github.com/zed-industries/zed/blob/61d40031a8a0ff4e5ed3cdecdcdc406c4a4336c5/crates/acp_thread/src/acp_thread.rs#L6558-L6580) draws its ring from the same ACP `usage_update` pair).

| Thread | Ring | Tooltip and name |
|---|---|---|
| Model connection, measured | unchanged: input against Core's threshold, `wait` at or above it | unchanged (`41.2k / 200k - Below threshold`) |
| Model connection, no figure yet | unchanged: track only | unchanged (`Usage or threshold unknown`) |
| Agent connection with a pair | fill `used / size` (full at most), always `accent` | the amounts only: `84.2k / 200k`; the name gives exact numbers |
| Agent connection without a pair, or `size` 0 | track only, the same button | `Unknown` / 「不明」 |
| Connection kind not read yet | unchanged: no ring | — |

- No threshold mark, no `wait` colour and no summarizing motion on an agent Thread: Core's summary does not run there and the agent summarizes by itself, so nothing may suggest that Shellboy will.
- The value is the one after the last Turn. It is not marked live; during a Turn it is the previous Turn's.
- Nothing is estimated: billed usage (`context_usage`) is never read for the ring, and a missing or zero `size` counts as no pair.
- Thread settings offer none of Core's summary rows on an agent Thread: `summary_max_chars` joins the threshold and target under `coreSummaryApplies` (Core #745 refuses an edit of all three there).
- The ring itself never goes away on an agent Thread: the pair arriving fills it, a new native session (which clears the pair, Core #745) empties it to the track (user, 12/24).
- A failed or late read of the Thread keeps the last value shown, as every Thread fact does; the next Thread change brings the new pair. Nothing asks for the pair on its own.

Styles: style.css in this directory

Missing or malformed `summarizing` never activates the ring; measured threshold states are unchanged.
