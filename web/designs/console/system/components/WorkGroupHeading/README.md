# WorkGroupHeading

The named summary of an existing History Work disclosure, including its windowed heading. Use the existing native disclosure pattern ([WAI-ARIA APG Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/)); the windowed caller supplies the same heading identity and ref as ordinary History. Membership and exactness remain with the accepted Work projection.

Keep count and status slots mounted. One compact row uses existing semantic Work icons as count labels rather than reserving five full caption widths. Fixed tracks reflow only where the available width cannot fit one row. CountValue formats the numeral; its tooltip and the spoken summary keep the full localized caption. Use Section for Inspector groups and ExecutionLine for individual executions, not this component.

Styles: style.css in this directory owns the fixed count tracks and separate status lane.

When the bank cannot fit all full-width slots, use the compact numeral variant capped at `99+`; preserve the uncapped localized fact in the accessible name and tooltip. The cap changes display only, never the underlying count or exactness.
