# PathBreadcrumb

Use in a file or folder picker to show one accepted location, not the draft in the address input or its suggestions. Pass canonical ancestor paths in root-to-parent order and provide the current folder's name and path. Ancestors navigate in place; the current segment is text with `aria-current="location"`. Do not stage a selection or provide a separate Up control here.

Use the [APG breadcrumb](https://www.w3.org/WAI/ARIA/apg/patterns/breadcrumb/) landmark and ordered list, [AppKit path control](https://developer.apple.com/documentation/appkit/nspathcontrol), [Windows BreadcrumbBar](https://learn.microsoft.com/en-us/windows/apps/design/controls/breadcrumbbar), and the [GTK path bar](https://github.com/GNOME/gtk/blob/gtk-3-24/gtk/gtkpathbar.c). At the Picker phone breakpoint, the shared Menu holds only middle ancestors; root, parent and current stay visible. Navigation targets use `size-touch`. The address field remains the full path and source for typing.

Styles: style.css in this directory.

Ordinary dismissal restores the overflow trigger. Selecting an ancestor or widening the layout hands focus directly to the stable address field, not to a disappearing menu or trigger.

The overflow menu returns a transfer disposition when choosing an ancestor, so the address control receives focus without restoring focus to the overflow trigger.
