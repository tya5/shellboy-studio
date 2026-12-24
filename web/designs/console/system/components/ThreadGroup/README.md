# ThreadGroup

- **Use for:** A band over a long group of Threads that can collapse: the sidebar Pinned, All and Archive bands; use the checkbox variant only where the group is selectable.
- **Do not use for:** Use ThreadItem or SelectRow for a Thread, ListDivider (`.group-label`) for a static group label that does not collapse, and Section for a subject card.
- **Why:** Design system v2 structure levels: a band is a group label with a surface. The inset surface between two lines shows where a group starts without looking like a row, and the whole band is one disclosure button.
- **Source:** [Apple HIG Lists and tables (section headers)](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables), [Material 3 Lists](https://m3.material.io/components/lists/overview), [Material 3 Divider](https://m3.material.io/components/divider/overview), [shadcn/ui Sidebar (SidebarGroupLabel)](https://ui.shadcn.com/docs/components/sidebar), [WAI-ARIA APG Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/), [Studio Thread list](../../patterns/thread-list.md)

## Band

A full-width, sticky, opaque band: `inset` surface, a `line` above and below, height `size-control` (`size-touch` at phone width). Its text is the group-label role: `type-caption` at weight 500 in `muted`, uppercase with `letter-caps` in an English UI. The count uses tabular numerals at caption size. The name is one line and truncates.

- No leading mark: bands carry no icon (the earlier Pinned pin mark and All list mark are gone). Rows carry the marks.
- No hover surface: the whole band is the accessible disclosure button (`aria-expanded`), and only its small trailing chevron (`size-icon-small`, `muted`, `fg` on hover) shows that it opens. Do not add a separate text link.
- The chevron uses the `size-row-action` column. The band has a `space-8` left inset and `space-row-inset` right inset. The whole band is the disclosure target.
- Spacing: `space-8` above a band that follows another group, `space-4` between the band and its first row. The first band has no top line.
- Pass `verbatim` when the name is owner data (a tag), and `mono` when it is machine text (a directory). Neither is uppercased.

The component accepts text-only labels (no icon slot), as bands carry no icon. The list container has no inline padding; the band fills it. Children remain in normal flow so the next sticky band displaces the previous one. The count is the full localized caption (for example `Threads: 7`) as plain text in the band's flow, right before the chevron (#503): no reserved count lane and no numeral cap, so the name truncates first. A partial count is followed by ` !`. Thread groups use thread captions, enrolled Inbox uses question captions, and the Awaiting entry is uncounted. While its owner read is in flight, use the existing LoadingCount in this slot, never a provisional zero, and mark the band `aria-busy` until the read settles.

An expanded, non-checkbox band may show one owner-scoped refresh icon between the count and the trailing chevron. The chevron remains in the fold control and keeps its usual column. Refresh uses the same compact icon treatment as a Section heading and is a separate button that does not toggle the band.

## Checkbox variant

The checkbox/bulk variant selects every listed row and shows mixed selection. With a disclosure it uses the same band, with exactly two adjacent controls: the checkbox label fills the full-height leading column (`size-control` wide, `size-touch` at phone width, matching SelectRow's checkbox) and the disclosure fills the rest of the band with no gap. Do not nest one control inside the other or center a short checkbox label in the band.

The band is one reusable ThreadGroup part, not screen-owned styling. Consumers supply the group fact and toggle callback. Do not use it as a Thread row.

Styles: style.css in this directory

Foldable group headings pair their chevron and label using [Icon alignment](../Icon/README.md).

Sidebar band counts use the body font family at caption size, not the code font.

The fold control's accessible name starts with its visible text: the band name, then the full localized count, including lower-bound wording (Studio 559, WCAG 2.5.3 Label in Name). `aria-expanded` carries the state; the action word (`show` / `hide`) and the partial-coverage note (`countPartial`) are its `aria-describedby` description, never part of the name. The count tooltip retains the full localized caption.

Use the same band for enrolled Inbox and the sidebar Awaiting you entry (#478).

An owner's own band (the enrolled Inbox) passes `ownerState`: a fixed slot one `size-icon-small` wide between the name and the count, reserved while it is empty (`null`), so the name never moves when the state changes (#608). It holds StatusMark's `OwnerStateMark`: unreachable is the status bar's lost-connection mark, sign-in needed the needs-action mark. The word is the mark's name and tooltip, and follows the name in the fold control's accessible name; it is not written on the band at any width. The state replaces the notice that stood above the rows. The enrolled Inbox computes one state of the group, read by the mark, the rows and Show more: the Studio's last answer (`OwnerSwitch.state`), or unreachable while the group is open and its own page failed, with its Refresh beside the mark; a folded group shows only the Studio's last answer. Unreachable keeps the rows where they are, blocked, naming the mark as their blocker; sign-in needed removes them. One section's failure never marks another section.
Place the Inbox band in the question list column rather than beside the page
layout. Its count describes the accepted owner question cut, not a Thread total.
The Awaiting you entry groups owner Sections and does not aggregate counts.
