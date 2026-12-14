# ChildrenChip

- **Use for:** Summarize qualified direct-child totals beside the parent Thread link, using waiting then running for urgency; disclose only locally revealable children.
- **Do not use for:** Use Chip for sidebar filter counts; never infer totals from the loaded subtree.
- **Why:** An in-flow chip leaves title and actions independent; a static chip avoids offering a disclosure that can't reveal anything.
- **Source:** [Studio Thread list (Orca, shadcn/ui, APG)](../../patterns/thread-list.md)

In-flow control beside a Thread link. It shows the exact direct-child count for the current archive scope,
with waiting-for-you and running marks when known and positive. Waiting for you takes color priority.
Keep it separate from the title link and action menu. The running total and direct-child count are independent owner facts.

References: Orca sidebar, shadcn/ui Sidebar, WAI-ARIA tree disclosure behavior.

Styles: style.css in this directory

Core's scoped `has_children` fact controls availability, not currently loaded descendants. If true but no direct-child count is known, render an uncounted disclosure instead of substituting zero. A read error or empty accepted page does not turn the fold into a static count.


Compact chips use the shared sizing tokens: 20px height, 10px status/meaning icons, 11px tabular numbers and symmetric 7px horizontal padding. Use the highest-priority represented state for the surface: waiting-for-you amber first, running blue next, otherwise neutral. References: Orca sidebar child count/urgency treatment; approved Studio sidebar mock v8, section 1a B1.

At phone widths the disclosure button extends its hit area vertically to the
shared touch size, without changing the chip or row size. The static summary
has no hit area, and the title and menu keep their own targets.

Icon-and-count pairs use [Icon alignment](../Icon/README.md).

Use the shared Tooltip (#255) to explain the same available facts
as the accessible name. The caller formats the displayed counts in the app
language and omits zero status subsets from the chip, while the label
can distinguish confirmed zero running children from an unknown running total. [APG Tooltip](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/).


The count may be omitted when Core reports `has_children` without count evidence. Keep the fold icon and localized accessible label; do not substitute a zero.

On the first child-page read, replace the chevron with the small spinner in the same slot (Kendo TreeView loading spinner, #451). Keep the count and disclosure control in place. Do not use this spinner for pagination or background refresh.

The child total and both urgency lanes stay fixed through missing counts and digit changes; loading swaps only the leading mark.

The count lanes use the shared non-badge numeral width so localized compact counts fit without moving their neighbors.

For tree rows, pass localized captions so the chip can compose full count facts into the button and tooltip without a second screen formatter.

A narrow ThreadItem container gives all three numeral lanes the same fixed width
and caps visible values at `99+`. Compact chip gaps and insets leave room for the
row title without moving the numeral lanes as counts arrive. The chip name and
tooltips retain full localized facts.
