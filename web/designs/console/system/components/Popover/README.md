# Popover

- **Use for:** Anchor short controls or menus above clipping boundaries with independent placement and focus return.
- **Do not use for:** Use ThreadDeleteDialog or WorkSheet for modal flows and Section for forms that belong in a pane.
- **Why:** A portal escapes clipping; its outside layer dismisses without activating underlying controls.
- **Source:** [Studio row actions (shadcn/ui, Radix, APG)](../../patterns/row-actions.md)

A portal-rendered anchored surface for short controls or menus that must escape row
and scroll-container clipping. It portals into the nearest ancestor modal dialog when
the anchor is inside one, keeping the surface in the dialog top layer; otherwise it
uses the document body. While open, it consumes Escape before the dialog default action,
closes itself, and restores focus. Tab dismissal remains in the bubble phase so Menu can
handle custom Tab and Shift+Tab destinations first; dialog Escape remains native when no Popover is open.
It stores a separate optional focus-return target
when opened; placement anchor and return target need not be the same element. Without one,
the target is the anchor the panel hung from, also when the caller closes it by clearing the anchor.
Whether a close (Escape, a press outside, a choice, the caller) returns the focus to it is the
[OverlayHost focus policy](../OverlayHost/README.md)'s decision. Do not count on a text field getting it back:
on a touch device only Escape returns the focus to one. Tab closes and lets focus move naturally. The panel opens below its anchor when it fits there or when
below has more room, otherwise above, and is never higher than the room on that side:
taller content scrolls inside it. It hangs from the anchor edge it opens at, so a height
change moves only its far edge. `align` picks the anchor edge the panel lines up with
(default `end`). When the panel itself changes size after it opened (entries that arrive later, such as a filter
catalog), it keeps its side and the edge it hangs from and moves only along the row, back inside the layer, so
it never stands past the window (#643). Room is measured in the panel's own fixed layer ([OverlayHost](../OverlayHost/README.md)), not in the window. A panel class may replace this placement with a phone sheet. While open, the transparent viewport layer consumes outside
pointerdown and closes on click, auxclick, or contextmenu without activating the page.

For Menu, pointer opening focuses the panel and keyboard opening focuses the first
entry. Selecting an entry returns focus to the menu trigger. Context menus may pass
a pointer coordinate as the placement origin with side-right/align-start placement,
shifting to the viewport gutter on collision. This follows Radix ContextMenu
`context-menu:254,256` and Popper alignment-axis shift `popper:244`, plus Radix
`dropdown-menu` modal dismissal and WAI-ARIA APG Menu Button focus behavior.

The model chooser (through MonitorPopover) is a non-modal dialog: `dialogLabel` names it.

Do not use this for modal dialogs, settings forms, or a surface that belongs inside a pane.

Styles are colocated in `system/components/Popover/style.css`.

Styles: style.css in this directory

Console menus mount to OverlayHost, or to the modal slot containing their anchor. Do not use for inline disclosures.

For short guidance with native links (App connection footer), opt into
`focusOnOpen`: focus enters the first action after positioning. Tab traverses
any other actions. Forward Tab from the last action closes and continues after
the trigger in page order; Shift+Tab from the first action closes and returns to
the trigger. If the focused control is removed or
disabled, the popover stays open: Tab continues from that place and Escape closes it
(see [OverlayHost](../OverlayHost/README.md)). This is
not a menu and does not replace its keyboard model.

An open floating panel suspends page-level shortcuts under the [OverlayHost keyboard policy](../OverlayHost/README.md), including when focus has left the panel.
