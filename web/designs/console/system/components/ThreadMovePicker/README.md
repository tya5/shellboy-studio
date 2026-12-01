# ThreadMovePicker

Provides the existing parent picker and preview/confirmation flow for a single Thread. Its candidate list is bounded and scrollable so it cannot displace the page on phone layouts.

- **Place:** Set parent in either the conversation header menu or the sidebar Thread row menu opens the same picker in the main shell's alerts area above the current view. Closing it dismisses the picker, not an already submitted move.
- **Do not use for:** bulk reparenting or a separate Threads destination; #138 removes those screens and keeps Move as a per-Thread operation.

Styles: style.css in this directory.
