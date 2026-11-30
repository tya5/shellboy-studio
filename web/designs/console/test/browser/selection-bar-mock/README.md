# Studio #209: Selection bar and phone drawer close

**Current review:** [Option A rebuilt with Studio toolbar tokens](SYSTEM-A.md). The comparisons below are archived from the previous round.

These mock-only options run in the actual Console integration fixture with the same synthetic Thread data as the earlier #209 captures (one selected Thread, Improve history search). The existing App sidebar, SidebarThreadSelection, SelectionBar, Button and Menu are mounted. The old standalone HTML is removed. Use `integration-fixture.html?view=sidebar-selection-mock&option=A|B|C` for the bars, or `integration-fixture.html?view=sidebar&drawer=ghost|text` for the drawer. Remove the mock paths after the choices are made.

- **A (recommended):** one row with icon actions and Close. It leaves the most space for the list without relocating the controls.
- **B:** labeled Archive and Delete, with the count above them. Two rows keep every label visible at default sidebar width.
- **C:** one bottom-pinned row. Its menu opens above the bar; the list starts higher, but the controls are farther from the Threads heading.
- **Drawer close:** recommend the borderless X at the right edge, centered vertically with the logo. The Close + chevron option is more explicit and uses more header room. Both keep the 44 px hit height, named close button, focus on open, and focus return on click or Escape. Desktop references are unchanged: this is a phone-only control. No hidden-button option: it would remove the visible dismissal path, and a scrim or gesture is not an equivalent substitute.

Selection sources: [Material contextual selection](https://m2.material.io/design/communication/selection.html) and [Gmail archive and selection](https://support.google.com/mail/answer/7401?hl=en). Drawer sources: [Material 3 navigation drawer](https://m3.material.io/components/navigation-drawer/guidelines), [Apple HIG modality](https://developer.apple.com/design/human-interface-guidelines/modality), and [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

Inspected every full-screen PNG using screenshot OCR and browser geometry. All 12 selection captures show the real open **Include descendants** menu and count, with no clipped actions. Phone destinations are hidden only during active selection, and Select Threads remains in the Threads menu outside selection. Browser checks verify close focus, click, Escape and focus return in the six phone drawer views. This is isolated Chrome with matched synthetic fixtures, not native Core, a physical phone, or an assistive-technology test. Core pin: `ee82d3d31df90cdb39ea3e80c4f59b761cf84f8d`; no native runtime.

| Mock | 390 light | 390 dark | 1440 light | 1440 dark |
|---|---|---|---|---|
| A | [PNG](captures/A-390-light.png) | [PNG](captures/A-390-dark.png) | [PNG](captures/A-1440-light.png) | [PNG](captures/A-1440-dark.png) |
| B | [PNG](captures/B-390-light.png) | [PNG](captures/B-390-dark.png) | [PNG](captures/B-1440-light.png) | [PNG](captures/B-1440-dark.png) |
| C | [PNG](captures/C-390-light.png) | [PNG](captures/C-390-dark.png) | [PNG](captures/C-1440-light.png) | [PNG](captures/C-1440-dark.png) |
| Drawer: current | [PNG](captures/drawer-baseline-390-light.png) | [PNG](captures/drawer-baseline-390-dark.png) | — | — |
| Drawer: ghost X | [PNG](captures/drawer-ghost-390-light.png) | [PNG](captures/drawer-ghost-390-dark.png) | [PNG](captures/drawer-ghost-1440-light.png) | [PNG](captures/drawer-ghost-1440-dark.png) |
| Drawer: Close + chevron | [PNG](captures/drawer-text-390-light.png) | [PNG](captures/drawer-text-390-dark.png) | [PNG](captures/drawer-text-1440-light.png) | [PNG](captures/drawer-text-1440-dark.png) |
