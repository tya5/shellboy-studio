# NavItem

- **Use for:** Navigate to a Studio view with a semantic icon, label and selected state; show a count only for items awaiting a person.
- **Do not use for:** Use PanelTabs to switch within the inspector and Button for actions.
- **Why:** A real link retains its accessible name when the rail hides the visible label.
- **Source:** 出典なし（この Studio で決めた）

A row that moves between views. Supply its semantic `IconRole`, label, current state,
and optional count. The role describes the destination (for example `nav.analytics`);
callers never select a glyph shape. The count uses `wait` and appears only for items
awaiting a person. A count that is only a lower bound is passed as `N+` (the same
form as PanelTabs); never pass an estimate.

In a collapsed desktop rail, the label is hidden visually; the link retains its
accessible name and native tooltip.

Styles: style.css in this directory


In the shell, the icon column is edge-anchored: expanded and collapsed navigation both center existing semantic icons at `size-shell-column / 2` from the left window edge. Preserve each existing IconRole glyph; collapse only hides labels and changes item alignment, not icon identity or styling.

Design system v2 structure levels: NavItem is a content row (icon, `type-label`, `hover` surface, `accent-bg` when current). A label over a run of items is the shared `.group-label`, never another NavItem and never an icon-bearing heading.

Horizontal icon-and-label navigation follows [Icon alignment](../Icon/README.md).

Use `onSelect` to dismiss a modal navigation drawer on in-place link activation
([Material 3 navigation drawer](https://m3.material.io/components/navigation-drawer/overview)).
It observes uncancelled, unmodified primary clicks, including keyboard activation.
Modified or non-primary gestures retain native link behavior and do not dismiss
the current drawer. The callback does not perform navigation.

The expanded link reserves its count lane before a count exists; compact navigation retains its existing overlay.

Compact count badges show `9+` for ten or more rather than clipping digits.

Pass the CountFact to the nav item, not a string; the item owns both the badge and the full accessible count.
