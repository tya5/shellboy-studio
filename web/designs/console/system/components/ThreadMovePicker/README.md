# ThreadMovePicker

Provides the existing parent picker and preview/confirmation flow for a single Thread. Its candidate list is bounded and scrollable so it cannot displace the page on phone layouts.

- **Place:** Set parent in either the conversation header menu or the sidebar Thread row menu opens the same picker in the main shell's alerts area above the current view. Closing it dismisses the picker, not an already submitted move.
- **Do not use for:** bulk reparenting or a separate Threads destination; #138 removes those screens and keeps Move as a per-Thread operation.

Styles: style.css in this directory.

Owner lifetime: the accepted-owner transition retires the shared Thread action controller before exposing the replacement. Submit through that controller; any follow-on operation must also be admitted by it. Retirement discards local intent and late receipts, not mutations already sent to Core. The Console remains mounted. If focus was inside the retired action surface, return it to its surviving opener or the Thread list.
