# ChildrenChip

- **Use for:** Disclose locally revealable child Threads in the leading tree track (H1, user approved 2026-12-15).
- **Do not use for:** Inferring totals from a loaded page or presenting a button for a static summary.

Render only the `thread.children` glyph in the `size-row-action` track. Use
`wait` for waiting-for-you first, then `accent` for running, otherwise `muted`.
Keep the localized direct-child total, waiting and running facts in the shared
Tooltip and accessible name, not visible numeral lanes. The direct-child and
running totals are independently scoped to the owner and archive filter.
Unknown counts are omitted, never represented as zero; `has_children` still
allows an uncounted disclosure. Known zero running is distinct from unknown.

The disclosure is a named button with `aria-expanded`, separate from the title
and menu. Keep the existing tree Left/Right focus and disclosure behavior.
On coarse pointers and at phone widths, the hit area and its paint stay
within the disclosure's own 24 px `size-row-action` track, as they do at
other widths. When `any-pointer: coarse` matches, the hit area extends
vertically to `size-touch`, with the same centered glyph and chip-height
hover fill. Keep the visible focus outline inset so it does not
paint over the title. A static summary has no hit area. On the first child-page
read, keep the same button and replace only its glyph with the loading spinner;
no spinner for pagination or background refresh. Reads, settlements and focus
handoff otherwise remain the tree owner's responsibility.

Styles: style.css in this directory
