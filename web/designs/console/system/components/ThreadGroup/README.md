# ThreadGroup

- **Use for:** A band over a long group of Threads that can collapse: the sidebar's levels (a machine, Needs you; Pinned, All and Archive under them) and the enrolled Inbox; use the checkbox variant only where the group is selectable.
- **Do not use for:** Use ThreadItem or SelectRow for a Thread, ListDivider (`.group-label`) for a static group label that does not collapse, and Section for a subject card.
- **Why:** Design system v2 structure levels: a band is a group label with a surface. The inset surface between two lines shows where a group starts without looking like a row, and the whole band is one disclosure button.
- **Source:** the user's choice of form A on Studio issue 654 (decision 8079088357), [VS Code Remote Explorer (host above its folders)](https://code.visualstudio.com/docs/remote/ssh), [Apple HIG Sidebars (at most two levels)](https://developer.apple.com/design/human-interface-guidelines/sidebars), [Apple HIG Lists and tables (section headers)](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables), [Material 3 Lists](https://m3.material.io/components/lists/overview), [Material 3 Divider](https://m3.material.io/components/divider/overview), [shadcn/ui Sidebar (SidebarGroupLabel)](https://ui.shadcn.com/docs/components/sidebar), [WAI-ARIA APG Disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/), [Studio Thread list](../../patterns/thread-list.md)

## Band

A full-width, sticky, opaque band: `inset` surface, a `line` above and below, height `size-control` (`size-touch` at phone width). Its text is the group-label role: `type-caption` at weight 500 in `muted`, uppercase with `letter-caps` in an English UI. The count uses tabular numerals at caption size. The name is one line and truncates.

- No leading mark: bands carry no icon (the earlier Pinned pin mark and All list mark are gone). Rows carry the marks.
- No hover surface: the whole band is the accessible disclosure button (`aria-expanded`), and only its small trailing chevron (`size-icon-small`, `muted`, `fg` on hover) shows that it opens. Do not add a separate text link.
- The chevron uses the `size-row-action` column. The band has a `space-8` left inset and `space-row-inset` right inset. The whole band is the disclosure target.
- Spacing: `space-8` above a band that follows another group, `space-4` between the band and its first row. The first band has no top line.
- Pass `verbatim` when the name is owner data (a tag), and `mono` when it is machine text (a directory). Neither is uppercased.

The component accepts text-only labels (no icon slot), as bands carry no icon. The list container has no inline padding; the band fills it. Children remain in normal flow so the next sticky band displaces the previous one. The count is the full localized caption (for example `Threads: 7`) as plain text in the band's flow, right before the chevron (#503): no reserved count lane and no numeral cap, so the name truncates first. A partial count is followed by ` !`. Thread groups use thread captions, enrolled Inbox uses question captions, and Needs you shows the number of waiting questions only while every machine's cut proves it (Studio issue 654). While its owner read is in flight, use the existing LoadingCount in this slot, never a provisional zero, and mark the band `aria-busy` until the read settles.

An expanded, non-checkbox band, or a heading without a fold, may show one owner-scoped refresh icon between the count and the trailing chevron. The chevron remains in the fold control and keeps its usual column. Refresh uses the same compact icon treatment as a Section heading and is a separate button that does not toggle the band.

## Checkbox variant

The checkbox/bulk variant selects every listed row and shows mixed selection. With a disclosure it uses the same band, with exactly two adjacent controls: the checkbox label fills the full-height leading column (`size-control` wide, `size-touch` at phone width, matching SelectRow's checkbox) and the disclosure fills the rest of the band with no gap. Do not nest one control inside the other or center a short checkbox label in the band.

The band is one reusable ThreadGroup part, not screen-owned styling. Consumers supply the group fact and toggle callback. Do not use it as a Thread row.

Styles: style.css in this directory

Foldable group headings pair their chevron and label using [Icon alignment](../Icon/README.md).

Sidebar band counts use the body font family at caption size, not the code font.

The fold control's accessible name starts with its visible text: the band name, then the full localized count, including lower-bound wording (Studio 559, WCAG 2.5.3 Label in Name). `aria-expanded` carries the state; the action word (`show` / `hide`) and the partial-coverage note (`countPartial`) are its `aria-describedby` description, never part of the name. The count tooltip retains the full localized caption.

Use the same band for enrolled Inbox (#478).

An owner's own band (the enrolled Inbox) passes `ownerState`: a fixed slot one `size-icon-small` wide between the name and the count, reserved while it is empty (`null`), so the name never moves when the state changes (#608). It holds StatusMark's `OwnerStateMark`: unreachable is the status bar's lost-connection mark, sign-in needed the needs-action mark. The word is the mark's name and tooltip, and follows the name in the fold control's accessible name; it is not written on the band at any width. The state replaces the notice that stood above the rows. The enrolled Inbox computes one state of the group, read by the mark, the rows and Show more: the Studio's last answer (`OwnerSwitch.state`), or unreachable while the group is open and its own page failed, with its Refresh beside the mark; a folded group shows only the Studio's last answer. Unreachable keeps the rows where they are, blocked, naming the mark as their blocker; sign-in needed removes them. One section's failure never marks another section.
Place the Inbox band in the question list column rather than beside the page
layout. Its count describes the accepted owner question cut, not a Thread total.

## Sidebar levels (form A)

The user chose form A on Studio issue 654 (decision 8079088357). One rule for the whole sidebar, set by `level`:

- **Level 1, the strip:** the band above, edge to edge, with its surface and lines: a machine's name (this Studio, the
  enrolled Studio) and Needs you. A machine's strip is drawn only while another Studio is enrolled.
- **Level 2, the label:** the same heading without fill or lines, opaque on the sidebar surface: Pinned, All and Archived,
  and inside Needs you each machine's name. Two strips never stand inside each other. A level 2 heading sticks below the
  level 1 strip it belongs to.
- Names start at `space-12` on both levels, as the Threads heading does. Count and chevron end at one x on every level
  (the band's `size-row-action` chevron column). No fill and no block moves with depth; the rows under a level are not inset.
- Rows: Thread titles at one x, children one step further in; Show more starts at the x of the titles it continues
  ([ThreadItem](../ThreadItem/README.md)).
- `OwnerThreadList` draws every owner's list under these headings from one value per owner; with one Studio alone the bands
  follow the same rule.

**A machine's level.** The sidebar draws the machine levels only when a remote owner is enrolled, a fact the bridge's
`hello` frame carries (`enrolled_owner`, a launch setting of the bridge; it changes only when the bridge restarts).
Loading, reconnecting or an offline enrolled Studio never adds or removes it; an offline enrolled Studio keeps its level,
with the unreachable mark in its slot once a request has found it so. No Thread row can be read before the `hello`, so until
then this Studio's place holds, without bands or a level, the list's own note where the connection says why no hello comes
(sign-in needed, owner unavailable), else the list's Loading status; the bands and, if enrolled, the levels arrive together.
A reconnect with the same value changes nothing. With no level, this Studio's list is always open, whatever an earlier fold
was. With one owner there is nothing to tell apart, so there is no machine level. Each machine's level controls its own
disclosure (#442): this Studio's starts open, the enrolled Studio's closed; counts are not aggregated across machines.

**State slot (#608).** The enrolled Studio's headings (its level 1 strip, and its level 2 name inside Needs you) end with
the fixed `ownerState` slot, reserved whether or not it holds a mark, so the name never moves. Its mark is centred on the
rows' status column through the sidebar's one row-end geometry (the rail width and end inset of
`shared/sidebar-thread-list.css`, read by rows and level headings alike); such a heading carries no count. Unreachable shows
the status bar's lost-connection mark, sign-in needed the needs-action mark; the word (`owners.unavailable` /
`owners.signIn`) is the mark's name and tooltip and is not written, at any width. `OwnerSwitch.state` reports the enrolled
Studio's last answer, written where every enrolled request passes: `ready` clears it, `sign_in_needed` sets sign-in; no
valid answer, a wrong owner, `unavailable`, `not_sent` or `unconfirmed` sets unreachable; a History read without a valid
answer, `read_only`, `grant_changed`, an aborted request or one for an earlier enrollment changes nothing. The transport
reports a watch result only after validation. A tree read never writes it, and neither does the flat list's read once that
list has an accepted cut (#619): its answer belongs to its cut alone, so a failed list neither marks the Studio for the Inbox
nor re-enters the link. Before its first accepted cut the flat list's read follows the rule above. Needs you's list is not
such a read, and a shaped `sign_in_needed` from any read is a denial. A Studio nobody has asked shows nothing, and nothing
polls for it. After loss, the transport reconnects at
1, 2, 4, 8, then 10 seconds while it has watch demand. Empty demand, retirement and sign-in denial stop it. Only the first
qualified watch answer re-enters the link, once; a qualified watch admits reads, not navigation. Authority comes from each
accepted cut (#654): the top-level rows from the list's cut, a parent's children from that child page's cut. A cut kept over
the loss (`unconfirmed`) or whose last read failed admits nothing until its own accepted replacement, whatever the connection
says meanwhile; its rows and More stay where they are and do nothing, described by the mark (`OwnerSwitch.list`, the one
projection the heading, the rows and More read). The mark is the Studio's last answer, else unreachable while any shown cut is
held. A list read refused under a healthy watch leaves Retry in More's place, the same node, and Retry stays usable (a child
page's refusal shows its own failure and Retry, #659); its accepted
read ends the mark. A list never accepted keeps its note in place of the rows, without a mark, and so does this Studio's own retention refusal of
the list (`owners.bounded`). The enrolled Refresh in Needs
you rechecks sign-in and stands under sign-in too, after the list's sign-in note; opening or mounting does not undo a denial. This Studio's level has no
slot: its state is the status bar's.
