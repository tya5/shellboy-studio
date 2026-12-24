# PanelTabs

- **Use for:** Switch among fixed Conversation inspector sections; retain counts, selected state and keyboard focus on the collapsed rail.
- **Do not use for:** Use NavItem for routes, Disclosure for headings and WorkSheet for the phone surface.
- **Why:** Tabs give local sections a selected state, while the icon rail stays usable without exposing hidden panel content.
- **Source:** [WAI-ARIA APG Tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/); [VS Code Activity Bar](https://code.visualstudio.com/docs/getstarted/userinterface#_activity-bar)

Use for the fixed conversation-panel sections, including Analytics and Settings. Follows the WAI-ARIA APG Tabs pattern and the VS Code icon-rail principle: the selected tab is explicit, and a collapsed rail shows icon, count and a focus/hover tooltip linked by `aria-describedby`. Rail arrow keys move focus without opening the panel; activation opens the selected tab. The conversation-panel WorkSheet uses the same tabs below 1180px.

Do not use for route navigation or collapsible section headings.

PanelTabs renders no heading element (#564). The selected tab names its panel through the tab itself and the `tabpanel`'s `aria-labelledby`; in icon-only mode the name beside the strip is plain text (`panel-tabs-heading`), so no second heading repeats it. The inspector's real outline place is its Sections: the Conversation inspector provides `HeadingLevel` 2, so each Section heading and each panel-detail heading is an `h2` under the shell's one `h1`.

References: WAI-ARIA APG Tabs; VS Code Activity Bar icon rail.

Styles: style.css in this directory

**Adaptive horizontal Tabs variant.** Use for fixed Conversation inspector sections. In the dock and in the explicitly placed bottom sheet, show all labels when their measured row fits. Otherwise show only the active label alongside every icon and count. If that row also does not fit, show icons and counts only and name the selected tab in the heading (`Panel · Tab`). The strip stays on one line without horizontal scrolling or truncation. Full accessible names stay on the same buttons at all widths. The inert measurement rows have no focus targets and are hidden from assistive technology. Do not use this for route navigation, unrelated WorkSheets, or the collapsed vertical rail.

The horizontal tabs and rail share the amber `panel-tab-count` part. Keep the accent underline, hover surface, and established badge tokens. See [Material 3 navigation bar](https://m3.material.io/components/navigation-bar/guidelines) for the active-label visual pattern; keyboard and semantics remain Tabs, not navigation links.

When the owning right panel is collapsed, the icon rail and counts remain interactive while all tabpanel content is hidden and unfocusable; the footer stays anchored in the flex middle. Do not keep active content visible in the collapsed rail.

Use an owner-provided count for each reply direction. A `+` suffix marks a lower bound in the existing badge. A badge shows only a positive count: a zero, exact or a lower bound (`0+`), shows no badge, in the tabs and in the rail. The section body shows the zero.

The Conversation sheet uses the horizontal tabs, with a minimum touch target on both axes in every mode.

Visible labels in the dock and sheet align to the icon at capital height.
Icon-only tabs and the collapsed rail retain their existing alignment.

In the dock and sheet, counts never reserve space in labelled tabs. The
badge sits at the tab's top-trailing corner at the same height as the badge
on icon-only tabs, where it overlaps the icon's top-trailing corner. A single
digit is circular; counts of ten or more display as `9+`. The rail keeps
its existing badge placement and count format.

A tab may supply a longer heading for its accessible name, tooltip, and the
selected heading in icon-only mode while keeping its visible label short.
Non-rail heading tooltips use the shared Tooltip for hover, keyboard focus,
and dismissal.

The Console layout supplies inspector tab order (#435). Use stable tab IDs and
leave focus, counts, dock, rail, and sheet behavior in the existing tabs and
host; do not use visual order to identify an inspector action.

Authored layout groups use the same `PanelTabs` and `PanelPage`. An App or
layout section can supply text without an icon; the strip retains all labels
and can scroll when it runs out of room. Built-in inspector leaves still pass
their normal icon, accessible name and count. The inspector destination owns
selection even when an App shares the group; a layout does not own the detail
lifecycle or Back focus.

Keep both the badge in the labelled tab corner and the icon-only badge out of
flow. `npm run check:badge-layout` exercises the dock and sheet in Chrome
(`CHROME_BIN` overrides the executable). It compares real tab and sibling
boxes for absent, one-digit, capped, and lower-bound counts. [VS Code's
activity badge](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/compositeBar/media/compositebar.css)
is a reference for an icon overlay; the exact Studio placement and format
are the established contract above.

The compact badge formatter is shared with other capped badges; the rail keeps its full count.

Callers pass an opaque CountFact. The tab owns the full accessible count, the capped horizontal overlay, and the unchanged rail format.
