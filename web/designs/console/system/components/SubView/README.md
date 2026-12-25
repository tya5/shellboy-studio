# SubView

- **Use for:** Frame a view with independently read sections, such as Settings and Analytics; use grouped search only for a long list.
- **Do not use for:** Use Section for one subject and PanelTabs for Conversation inspector sections.
- **Why:** URL-backed panes preserve the current section, and the page heading stays visible when phone navigation is closed.
- **Source:** [Studio Settings pattern (Orca, VS Code, macOS)](../../patterns/settings.md)

The frame for a view split into sections, used by Settings and Analytics. Prefer panes to one long scroll when a view holds subjects read separately. Keep the selected section in the URL hash and read a section's data only when it opens. Each pane starts with a shared `PageHeader`, so the section's name stays visible when the list is closed on a phone.

Layout: `system/layout.css`.


SubView supports optional grouped navigation and local search while preserving the existing ungrouped mode used by Analytics. Inspired by Orca, VS Code, and macOS System Settings. Use grouped search when a section list is long; do not add it to a small, already-scannable navigation.

Keep navigation inside the section column and the title inside the pane. The application frame owns navigation to other views; SubView does not render a breadcrumb row or an exit control.

Search highlights the destination with a matching `data-setting-id` instead of matching translated text.

When a search result belongs to a detail that is not yet mounted, the owning
screen may handle it with `onSearchResult` and return `true` to bypass SubView's
ordinary scroll/highlight. The owner opens and focuses that destination. This
hook does not write settings or introduce another editor.

Pass the stable view key, not disclosure props. SectionNav reads the shell layout, owns the disclosure and focus, and saves the desktop choice per view. SubView still keys pane content by section; use SectionNav directly for Apps, whose frames must stay mounted.

On phones, SubView forwards the shared SectionNav opener to the selected pane’s first toolbar (#387). The sidebar remains a desktop-only slot; the pane retains its existing section key.

On phones, the `secnav-toolbar` row occupies the full-width toolbar slot. A wrapper containing that slot also stays full width, so PageHeader can sit inside an existing mounted pane without moving its content. Siblings of the row or its enclosing wrappers occupy the inset body slots, including PageHeader descriptions and secondary toolbars. The slot inset belongs to this frame: a slot's own margin (a heading without a card, such as Appearance's Theme and Language) never takes it away, and no slot adds its own side margin (#644). Do not add pane padding to the toolbar path. Desktop pane spacing is unchanged.

Focus reveal scrolls only this component's owned scrollport, never an outer viewport.
