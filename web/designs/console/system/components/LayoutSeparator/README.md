# LayoutSeparator

- **Use for:** Resize an expanded desktop sidebar or conversation panel with a named, bounded pointer and keyboard splitter.
- **Do not use for:** Use ShellToggle to collapse a pane; omit the splitter on collapsed rails, the phone drawer and WorkSheet.
- **Why:** The component owns pointer capture and keys, while the caller retains independent width preferences.
- **Source:** [WAI-ARIA APG Window Splitter](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/)

Use the [WAI-ARIA APG Window Splitter](https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/) for the expanded desktop sidebar or conversation panel. Name the separator and link its controlled pane. The component owns pointer capture and keyboard interaction; its caller supplies the current width and bounds and writes the existing per-browser preference. There is no fixed maximum width: the caller bounds each panel by the app width minus the other pane minus the conversation column's minimum (`shellWidths` in `system/layout.ts`), and a saved width that no longer fits is shown clamped but not rewritten. The separator is absent while its pane is collapsed. Do not use it for the phone drawer or Work sheet.

Drag or press Left/Right to move the boundary (left widens the right panel). Shift uses a larger step; Home/End select minimum/maximum width. When any pointer is coarse, the sidebar splitter is hidden: use ShellToggle to collapse or expand the sidebar. The right panel splitter keeps its 44 px touch target.

The left separator is rendered inside the sidebar landmark it resizes (`AppSidebar`'s `separator` slot, last child of the `aside`), so it is never outside every landmark (axe `region`, #564). It is absolutely positioned against the shell, as before; the sidebar's `overflow` does not clip it. The right separator sits inside the conversation panel.

Styles: style.css in this directory

Both idle rails use the same strong boundary token so they are visible before
focus; do not replace the existing focus treatment or change the hit width.
The rails end at the top of the shared bottom band, and the right rail starts
below the header row (Shell panels, #544).

Between adjacent Conversation columns, the same splitter occupies the one-pixel
line and changes only its neighbours. Drag previews without writing; release
commits once, while Escape, lost capture, or a changed layout cancels. Arrow
keys commit directly. IME and overlay keys belong to the input or overlay.
Sidebar and inspector callers preview in the shell and commit their width
preferences only on release or a handled key.

Between Conversation columns the coarse-pointer target is `size-touch` wide
and starts below the document tabs. The drawn line remains 1 px.

Between panes in a column, use the horizontal splitter: Up/Down changes the
upper pane's height (16 px, or 32 px with Shift). Its target starts at the
composer's lower edge and extends 4 px below the line unless a coarse pointer
is available, in which case it has no part below the line.
At a crossing, the column splitter takes the pointer. Where columns have
stacked, the screen draws a passive row line instead of mounting a splitter.

Keyboard resizing and the separator's drag-cancel Escape defer while an overlay is open under the [OverlayHost keyboard policy](../OverlayHost/README.md).
