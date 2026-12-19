# SectionNav

- **Use for:** Navigate between sections inside a SubView; use grouped navigation for Settings (with search) and Analytics (without search).
- **Do not use for:** Use NavItem for top-level routes and PanelTabs for inspector panels. Keep short lists ungrouped.
- **Why:** URL-backed destinations persist selection; narrow layouts retain accessible navigation without sideways page scrolling. Design system v2: group labels are clearly labels, not items.
- **Source:** [Studio Settings pattern (Orca, VS Code, macOS)](../../patterns/settings.md), [shadcn/ui Sidebar (SidebarGroupLabel)](https://ui.shadcn.com/docs/components/sidebar), [Apple HIG Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)

The sections inside one view, such as Settings or Analytics. Use it through SubView.
Each item supplies a semantic `IconRole` for its destination, not a glyph name. The
section location stays in the URL hash. Use `SubView` for keyed panes, or mount `SectionNav` directly beside retained
content, as Apps does. Settings groups sections and searches within them.
Analytics groups Usage and Resources without search. On phones, the disclosure
opens a sheet with the same links and touch-sized rows.

The first search result is preselected and Enter opens it. Setting results reveal their destination row; on phones the results replace the section select.

Search rows supply a destination ID independent of the localized label; repeated connection fields include the connection name in result copy.

Group labels are `h2` headings under the route's `h1`, siblings of the pane's PageHeader `h2` (#564). Group labels use the shared `.group-label`: `type-caption` at weight 500 in `muted`, uppercase with `letter-caps` in an English UI, with no icon, surface or hover, and not clickable. Items keep their icon, `type-label`, `hover` surface and `accent-bg` selection. The label's left edge is the items' icon edge (`space-8`). Groups are `space-16` apart (the list's `space-8` gap plus `space-8`), and a label sits `space-4` above its first item.

Grouped Settings navigation follows [VS Code Settings](https://code.visualstudio.com/docs/getstarted/settings), [macOS System Settings](https://support.apple.com/guide/mac-help/change-system-settings-mh15217/mac), and [shadcn/ui Sidebar group labels](https://ui.shadcn.com/docs/components/sidebar): group labels are static and iconless, with the same start edge as the item icons. Phones show the same groups and destinations in the sheet.

Horizontal section entries follow [Icon alignment](../Icon/README.md).

Enter in the search field does not open a result while confirming an IME conversion.

## Shared disclosure (Studio #315, #357)

Apps, Settings and Analytics use the same secondary navigation, not the global sidebar.
On desktop, expanded uses `size-section-nav`; collapsed uses a `size-touch`
control track with `space-8` insets. The adjacent detail fills the remainder.
The column uses `space-16` block and `space-8` inline insets and the existing
`line` separator. Navigation rows use `size-control` minimum height (`size-touch`
on coarse pointers), `space-8` inline spacing and `space-4` between rows.
A selected item has one `accent-bg` fill across the entire row. The name opens
the destination; status is a noninteractive slot and Close is a separate action,
revealed on hover or keyboard focus (visible on coarse pointers).

On phone the collapsed affordance is a `size-touch` button in the first toolbar.
Open the existing WorkSheet for the same navigation, using its spacing, scroll
and focus-return behavior; Escape, Close or selecting a destination dismisses
it. The desktop preference is remembered independently per viewer and view;
the phone sheet is transient and starts closed. The content lifetime is not
owned by navigation. No extra wrapper border or top tabs.

References: [Material 3 list–detail](https://m3.material.io/foundations/layout/canonical-layouts/list-detail),
[VS Code primary sidebar](https://code.visualstudio.com/docs/getstarted/userinterface#_primary-side-bar),
and [APG disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/).

SectionNav always owns disclosure. Callers supply the view key and section items. The shared shell context supplies the existing preference API and CSS-derived container mode; a narrow container uses a transient WorkSheet and returns focus to its opener; it never writes the desktop preference. The sidebar panel glyph is the disclosure, not a route back. App rows may have a sibling Close action, shown on row hover, focus within, or selection on fine, hover-only devices. With any coarse pointer, Close stays visible and does not activate the app. Pass active app error facts through row status and the aggregate label; the label is announced only on the collapsed disclosure. Do not use this for global navigation or for app lifecycle management.

Place the named-app validation reason on the Open action, not on a navigation row or the name field. The blocked action stays focusable.

Styles: style.css in this directory.

On phones, the `phoneOpener` slot belongs at the leading edge of the first toolbar row (#387), following the Console Conversation header toggle. Use `secnav-toolbar` for the header-sized row and keep the sidebar slot empty on phones. Do not render an opener-only row or create another disclosure control.

The desktop search row declares its laid-out extent to the shell. The phone sheet does not contribute.
