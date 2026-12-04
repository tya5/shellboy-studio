# ThreadMovePicker

Provides the existing parent picker and preview/confirmation flow for a single Thread. Its candidate list is bounded and scrollable so it cannot displace the page on phone layouts.

- **Place:** Set parent in either the conversation header menu or the sidebar Thread row menu opens the same picker in the main shell's alerts area above the current view. Closing it dismisses the picker, not an already submitted move.
- **Do not use for:** bulk reparenting or a separate Threads destination; #138 removes those screens and keeps Move as a per-Thread operation.

Styles: style.css in this directory.

The inline surface owns focus return when dismissed while focused. After the
commit it tries the visible invoking control, then the closed drawer's opener
or the collapsed rail's expand button, otherwise the visible list heading.
Callers supply the resolver and do not add a second return handler; already
moved focus is left alone.

Place loading and pending reasons with the affected candidate or confirmation action. The affected Button remains focusable. Do not present a move refusal as mere pending; retain the existing refusal feedback.
