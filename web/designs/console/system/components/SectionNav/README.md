# SectionNav

- **Use for:** Navigate between sections inside a SubView; use grouped navigation with group labels and search only for long Settings lists.
- **Do not use for:** Use NavItem for top-level routes and PanelTabs for inspector panels. Keep short lists ungrouped.
- **Why:** URL-backed destinations persist selection; narrow layouts retain accessible navigation without sideways page scrolling. Design system v2: group labels are clearly labels, not items.
- **Source:** [Studio Settings pattern (Orca, VS Code, macOS)](../../patterns/settings.md), [shadcn/ui Sidebar (SidebarGroupLabel)](https://ui.shadcn.com/docs/components/sidebar), [Apple HIG Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)

The sections inside one view, such as Settings or Analytics. Use it through SubView.
Each item supplies a semantic `IconRole` for its destination, not a glyph name. The
section location stays in the URL hash. At narrow widths the links wrap into rows
of tabs, at least 44px high, so every section stays visible and nothing scrolls
sideways.

Styles are colocated in `system/components/SectionNav/style.css`.

Styles: style.css in this directory

Grouped navigation and search can be enabled by SubView for a long section list; Analytics leaves both disabled. Settings uses visible localized names and descriptions, then a compact select at phone width. References: Orca settings, VS Code settings, and macOS System Settings. Do not use grouped search for short lists.

The first search result is preselected and Enter opens it. Setting results reveal their destination row; on phones the results replace the section select.

Search rows supply a destination ID independent of the localized label; repeated connection fields include the connection name in result copy.

Group labels use the shared `.group-label`: `type-caption` at weight 500 in `muted`, uppercase with `letter-caps` in an English UI, with no icon, surface or hover, and not clickable. Items keep their icon, `type-label`, `hover` surface and `accent-bg` selection. The label's left edge is the items' icon edge (`space-8`). Groups are `space-16` apart (the list's `space-8` gap plus `space-8`), and a label sits `space-4` above its first item.

Grouped Settings navigation follows [VS Code Settings](https://code.visualstudio.com/docs/getstarted/settings), [macOS System Settings](https://support.apple.com/guide/mac-help/change-system-settings-mh15217/mac), and [shadcn/ui Sidebar group labels](https://ui.shadcn.com/docs/components/sidebar): group labels are static and iconless, with the same start edge as the item icons. Phones show the same destinations in a native select, without headings as selectable options.

Horizontal section entries follow [Icon alignment](../Icon/README.md).

Enter in the search field does not open a result while confirming an IME conversion.
