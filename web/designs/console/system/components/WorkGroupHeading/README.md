# WorkGroupHeading

The named summary of an existing History Work disclosure, including its windowed heading. Use the existing native disclosure pattern ([WAI-ARIA APG Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/)); the windowed caller supplies the same heading identity and ref as ordinary History. Membership and exactness remain with the accepted Work projection.

Counts read as captioned facts ("3 tools", "2 reasoning steps") in natural flow and wrap with the available width. Only present counts render; there are no reserved empty tracks and no icons as count labels. Exceptions (interrupted, not shown) follow after a divider at the trailing edge; interruptions use the problem colour. A running group shows the running StatusMark; a failed group shows the failed label in the problem colour. The accessible name carries every present fact and the state. Use Section for Inspector groups and ExecutionLine for individual executions, not this component.

Keep the same muted caption, neutral frame, and bottom rule in both disclosure states. The shared `size-icon`, `type-caption`, and `space-4` block padding yield a 26 px single-line header in the shipped themes; allow additional lines when the facts wrap. A fixed leading slot holds the shared right-facing chevron before the layers icon; it points down when the native disclosure is open. Opening must not move the chevron, icon, or facts.

Styles: style.css in this directory owns the shared header appearance, wrapping fact rows, and exception divider.

Icons as count labels are not part of this component (#490); they need their own design Issue with competitor research and a user-approved before/after mock.

At narrow widths (#665), keep the grouped heading on one line, with tighter tokenized insets. The accessible name still carries every count and the state.
