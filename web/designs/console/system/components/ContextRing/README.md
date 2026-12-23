# ContextRing

- **Use for:** Place beside Send/Stop to show measured input against the threshold and indicate owner-reported summary activity; open the Thread Analytics tab for measured usage and compaction.
- **Do not use for:** Use Meter for a resource budget elsewhere. Do not use this ring for time or summarization progress.
- **Why:** Measured fill and indeterminate summary activity answer different questions. Only the current owner flag activates the amber arc; missing values never produce a guessed fill.
- **Source:** [Studio #66: Orca and ChatGPT composer context indicators](https://github.com/tya5/shellboy-studio/issues/66); [Studio #79](https://github.com/tya5/shellboy-studio/issues/79); [Studio #80](https://github.com/tya5/shellboy-studio/issues/80)

Use beside the composer's send/stop controls, only on a Thread whose connection is `http`: Core's summary threshold applies only there, and an agent's reported input is the sum of its requests, not the size of its context. On an agent Thread, and while the connection's kind is not known yet, the composer has no ring rather than one that later goes away; the Usage tab stays in the right panel (#601). `contextFacts` decides this from the connection kind of the last accepted config read, which a lost owner, a Core restart or a failed read does not clear; Thread settings offer the summary threshold and target under the same rule. The fill shows the measured input relative to the configured threshold, not time or summarization progress. The tooltip shows the measured input and Core's reported effective threshold using shared compact token units (for example, `41.2k / 200k`), followed by the state. The button's accessible name gives the exact amounts. A reported zero is `off`; missing values never produce a guessed number. The button opens the Thread Analytics tab (Orca/ChatGPT composer context indicator, Studio #66). Before the first measurement or when the threshold is missing, keep the same disclosure button with only its track and an unknown-state label; zero explicitly means disabled. When Core reports `thread.get.summarizing: true`, a same-size HTML wrapper rotates at the existing motion token (the circular track is symmetric), or the ring becomes stationary and dotted under reduced motion. It is indeterminate, not a progress estimate; use no new StatusMark.

The summarizing transform targets an inline-grid HTML wrapper rather than the SVG root (Studio #144; compositor-friendly transform pattern from the web.dev Animations guide). The wrapper retains the ring token dimensions; `will-change` is limited to the summarizing state and no-preference motion.

Styles: style.css in this directory

Missing or malformed `summarizing` never activates the ring; measured threshold states are unchanged.
