# Section

- **Use for:** Use a titled card for one Settings or Analytics subject; name the owner read when showing owner data.
- **Do not use for:** Use ListDivider between repeated rows; don't nest Sections for spacing or combine unrelated subjects.
- **Why:** A card groups editable SettingRows or a FactList without confusing the scope of the heading and actions.
- **Source:** [Studio Settings pattern (Orca, VS Code, macOS)](../../patterns/settings.md)

A titled card for one subject, including a request recipient. Use `count` for the owner-provided count beside the title (inexact counts retain the `+`). `source` states which owner read the numbers come from; every section that shows owner data has one. `actions` sits at the end of the heading row. Don't nest one Section inside another.

Styles are colocated in `system/components/Section/style.css`.

Styles: style.css in this directory


Section renders the card surface for one subject and contains SettingRows or read-only FactLists. It follows Orca settings, VS Code settings, and macOS System Settings. Do not nest Sections for spacing or use them to group unrelated subjects.

Settings search may assign a stable `settingId` (for a row, use its Core key or namespaced preference ID). IDs are not display labels and must not depend on the language.

Activity uses this card via `Section`. Before the first result, show loading;
then show the settled rows and count, or the empty line for a complete empty
result. Refresh in flight is not a display state: keep everything previously
shown, including an earlier failure notice. After a failed refresh or disconnect,
show a failure notice beside the previous result, including a retained empty
line. With no previous result, show only the read failure. Explicit pagination
and mutation admission are separate from these read states.

Use `compactActions` for a small trailing action that stays on the same line as the title. The default header still wraps.

For a divided card list, put each complete row in `SectionRow` inside `SectionBody`. Keep notices and pagination outside the row slots.

An inspector that removes a focused row action may supply the section heading as a programmatic focus fallback. The heading does not enter the tab order.

Use `hideHeading` only when the surrounding pane already shows the card title in its own heading (Settings Instructions on phones, #387). Keep the card label and content insets; ordinary cards and Thread Instructions retain their headings.

Conversation inspector groups reuse this rounded section card. `inspectorHeading` makes the existing title and count secondary without changing the card or heading semantics. Use it for every card in Decisions, Activity, and Thread, including outputs, usage, and Thread-scoped Settings. Keep the accepted count next to the caption when there is one. Use flat fact rows within it, not dividers or a card per row. See Studio #420.

Use `disclosure` when the card title is the native disclosure trigger (HTML `details`/`summary`). This replaces the static heading; use a normal Section for named heading actions, counts, or a fixed heading.

Use `headingStatus` for a short, noninteractive status scoped to a static card; it appears after the count with muted caption styling. Do not use it for unscoped messages or disclosure titles.

## Conversation panel (#457)

Use one rounded Section per subject (Apple inspector groups and Primer empty states).
Pass a localized `status` for loading, errors, partial reads, or a retained read failure.
Pass `empty` for an accepted empty list only; Section draws one muted line and no icon or explanation.
`SectionPages` scopes the five-row preview to its panel. `list` accepts typed ListRow slots in owner order. Outside `SectionPages`, every accepted row and the continuation are shown directly. Use `beforeRows` for an uncounted status row, not a data row that should take a preview slot.
The preview exposes one overflow action. Use the accepted exact count for Show all, or Show list when coverage is incomplete; only the isolated list shows continuation. Back restores the preview and returns focus. Keep the list ID stable through read transitions; the shared page owner retires an ID when its Section leaves.
Use `SectionGroup` for secondary disclosures inside a card, not another rounded Section.

Use the `group` slot for secondary Sections such as the Automation disclosures. It keeps the selected disclosure mounted on its isolated list page, hides sibling subjects, and restores the same open disclosure on Back. Do not use it for a second level of rounded cards.
