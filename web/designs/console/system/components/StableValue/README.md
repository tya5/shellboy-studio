# StableValue

Use for a short status or elapsed value beside another fact or control. Mount the slot even when its value is absent. Tokens reserve the same width in each variant and longer values ellipsize, retaining their text for assistive technology. Do not use for prose, a whole status announcement, or a badge whose established contract is an overlay (PanelTabs).

Use `ClockTimeValue` for an ISO wall-clock fact with localized display text in a typed row. Its lane keeps the normal caption reservation but grows to the full text width; do not use it for an updating elapsed duration.

Styles: style.css in this directory.

## Adjacent value inventory (#474)

| Owner | Changing value | Reservation |
| --- | --- | --- |
| PanelTabs | Inspector counts | Existing dock, sheet and rail overlays; horizontal cap is `9+` |
| Section | Heading count, trailing row status/chevron, secondary elapsed or other right fact | Count and elapsed widths; stable trailing grid track |
| ThreadGroup | Sidebar band count, loading placeholder, partial marker | Plain caption in the band flow before the fold chevron |
| ThreadItem | Pending badge; unread title | Pending lane; unread remains bold, with no new badge |
| ChildrenChip | Descendant, awaiting and running totals; loading mark | A fixed disclosure lane; descendant counts live in the tooltip and accessible name |
| NavItem, FilterMenu | Route and active-filter badges | Reserved expanded route lane; overlays on compact navigation and filter control |
| ListDivider, QuestionItem, PageHeader | Recipient count, pending count beside age, page metadata | Fixed count or status lane |
| ConversationHeader, ExecutionLine | Header status, History status/elapsed, Inspector elapsed | Fixed mark or caption lanes |

The inventory covers changing facts adjacent to other controls or facts; a
standalone announcement, paragraph, skeleton collection, or a changed list
membership is not a badge. `npm run check` checks the typed count and markup boundary without a browser.
`npm run check:badge-layout` is the Chrome-qualified invariant. Captures are
opt-in with `BADGE_CAPTURES`.

References: [VS Code Activity Bar](https://code.visualstudio.com/docs/editing/getting-started/userinterface#_activity-bar)
for the overlay precedent; [Claude Desktop](https://claude.com/download),
[ChatGPT release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes),
and [Codex app](https://openai.com/index/introducing-the-codex-app/) for sidebar
context, not as sources for changing Studio's existing badge contract.

Use `CountBadge` for compact badges with the `9+` cap and one-digit lower bounds. The full count remains available in the tooltip, and callers with a titled control keep the exact or lower-bound count in their accessible name. Use `CountValue` for non-badge count facts; pass a typed count and exactness, not formatted JSX or status.

Use `CompactCountBadge` when a tight row must keep its badges and neighboring
slots aligned even with no count, such as the sidebar Thread's pending lane.
It reserves the maximum badge spelling's footprint even when empty, and
renders only the actual visible badge, if any. The reservation and the badge
are hidden from assistive technology: the caller must include the real exact
or lower-bound count in the accessible label of the associated row or control.

For large non-badge counts, use localized compact notation rounded down. Keep
`+` only for owner-proved lower bounds. Expose the full localized count in the
accessible text and tooltip; reserve width for the widest supported compact
form. Compact badge caps and rail rendering are separate contracts.

CountPhrase uses the same count spelling in translated prose. Leave the count placeholders in the pattern and pass facts separately. Use CountValue, not prose, for fixed geometry.

Build an owner count with `countFact(evidence)` from `CountEvidence` (`countFromCut` in `ui-core/src/accepted-page.ts`); unknown evidence gives no fact. Use `localCount(n)` only for an exact count the UI owns itself, such as the active filter count. The raw-number `countFact(n, exact)` is deprecated; its remaining sites are listed in `system/count-slots-allowlist.txt` and move to evidence step by step (#558).

`hiddenCount` returns a count fact for the number of rows the continuation can account for, or no fact when none are hidden. A lower-bound total cannot authorize a larger continuation count.

`spelling.ts` is private to the shared presentation owners that render counts or compose accessible names. Other modules use the public fact constructors and renderers; the boundary check covers both `.ts` and `.tsx` import edges.

`ByteSizeValue` uses larger binary units for high-capacity storage totals so they fit the same `size` slot, with the ordinary byte caption in its tooltip. Its containing Section reserves the compact slot even when the size is unavailable.

`ByteSizeValue` keeps the bound, number, and unit in one unbroken value and includes the bound in the expanded value.
